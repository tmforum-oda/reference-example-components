'use strict';

const {TError, TErrorEnum} = require('./errorUtils');
const {OWNERSHIP, OWNER_ROLE} = require('./ownership');

/**
 * Works out which organization a resource belongs to, from the rules in ownership.js. This file
 * is the same for every API: change ownership.js, not this.
 *
 * An owner is the related party with the role OWNER_ROLE that refers to an Organization. The party
 * is the item of relatedParty itself, or its partyOrPartyRole in APIs of TM Forum's version 5. A
 * resource also belongs to the owners of whatever contains it. One that is created before it is
 * linked to anything carries the organization of its creator in _organization, which is never
 * sent to clients.
 */
const RESOURCES = Object.keys(OWNERSHIP);
const parentsOf = type => OWNERSHIP[type].parents || [];
const referencesOf = type => OWNERSHIP[type].references || {};
const isRoot = type => Boolean(OWNERSHIP[type].root);
const hasOwner = type => Boolean(OWNERSHIP[type].owner || isRoot(type));

// A mistake in ownership.js could show data to the wrong organization, so it stops the service
for (const type of RESOURCES) {
  const wrong = message => { throw new Error('ownership.js: ' + type + ' ' + message); };
  if (!hasOwner(type) && parentsOf(type).length === 0) wrong('needs root, owner or parents');
  if (isRoot(type) && parentsOf(type).length > 0) wrong('cannot have both root and parents');
  Object.entries(referencesOf(type)).forEach(([attribute, target]) => {
    if (attribute.split('.').length > 2) wrong('has the reference ' + attribute + ', which is nested more than one level');
    if (!OWNERSHIP[target]) wrong('refers in ' + attribute + ' to ' + target + ', which is not listed');
  });
  parentsOf(type).forEach(parent => {
    if (!OWNERSHIP[parent.type]) wrong('has the parent ' + parent.type + ', which is not listed');
    if (Boolean(parent.listedIn) === Boolean(parent.refersTo)) wrong('needs either listedIn or refersTo for the parent ' + parent.type);
    // Without this, a caller could use the link to take a resource, or to see it
    const [from, attribute, to] = parent.listedIn ? [parent.type, parent.listedIn, type] : [type, parent.refersTo, parent.type];
    if (referencesOf(from)[attribute] !== to) wrong('has the parent ' + parent.type + ', so ' + from + '.references needs ' + attribute + ': ' + to);
  });
}

const asList = value => (value === undefined || value === null ? [] : [].concat(value));
const idOf = reference => (reference !== null && typeof reference === 'object' ? reference.id : reference);
const idsOf = references => asList(references).map(idOf).filter(id => id !== undefined && id !== null);
// "productRelationship.product" is the "product" of each item in the list "productRelationship"
const nameOf = attribute => attribute.split('.')[0];
const referenceIn = (attribute, item) => {
  const nested = attribute.split('.')[1];
  return nested ? (item || {})[nested] : item;
};
const idsAt = (doc, attribute) => idsOf(asList(doc[nameOf(attribute)]).map(item => referenceIn(attribute, item)));
const overlaps = (a, b) => a.some(value => b.includes(value));
const flat = lists => [].concat(...lists);
const exactly = text => new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
const ROLE = exactly(OWNER_ROLE), ORGANIZATION = exactly('Organization');

const PARTY = 'partyOrPartyRole';

/** The ids of the organizations that a resource names as its owner. */
function ownersOf(doc) {
  return asList(doc.relatedParty)
    .map(related => ({ role: related.role, party: related[PARTY] || related }))
    .filter(({ role, party }) => ROLE.test(role || '') && ORGANIZATION.test(party['@referredType'] || ''))
    .map(({ party }) => party.id);
}

const ownedBy = organizations => {
  const named = party => ({ [party + 'id']: { $in: organizations }, role: ROLE, [party + '@referredType']: ORGANIZATION });
  return { $or: [
    { relatedParty: { $elemMatch: { ...named(''), [PARTY]: { $exists: false } } } },
    { relatedParty: { $elemMatch: named(PARTY + '.') } }
  ] };
};

// The attribute holds an id, a reference with an id, or a list of either
const pointsTo = (attribute, ids) => ({ $or: [{ [attribute + '.id']: { $in: ids } }, { [attribute]: { $in: ids } }] });

// What the rules read from a resource of this type
function fieldsOf(type) {
  const listed = flat(RESOURCES.map(child => parentsOf(child).filter(p => p.type === type && p.listedIn).map(p => p.listedIn)));
  return ['relatedParty', '_organization', ...parentsOf(type).map(p => p.refersTo).filter(Boolean), ...listed];
}

function find(db, type, criteria, fields = fieldsOf(type)) {
  const projection = { _id: 0, id: 1 };
  fields.forEach(field => { projection[field] = 1; });
  return db.collection(type).find(criteria, { projection }).toArray();
}

/**
 * Follows links from the given resources until there are no new ones.
 * @param {Object} start - lists of resources by type
 * @param {Function} next - gives the [type, criteria] pairs of what a list of resources leads to
 * @returns {Object} everything found, as a Map by id for each type
 */
async function walk(db, start, next) {
  const seen = {};
  RESOURCES.forEach(type => { seen[type] = new Map(); });
  let batches = Object.entries(start);
  while (batches.length > 0) {
    const queries = [];
    for (const [type, docs] of batches) {
      const fresh = docs.filter(doc => !seen[type].has(doc.id));
      fresh.forEach(doc => seen[type].set(doc.id, doc));
      if (fresh.length > 0) queries.push(...next(type, fresh));
    }
    batches = await Promise.all(queries.map(async ([type, criteria]) => [type, await find(db, type, criteria)]));
  }
  return seen;
}

/** The ids of everything that belongs to the organizations, by resource type. */
async function resourcesOf(db, organizations) {
  const start = {};
  await Promise.all(RESOURCES.map(async type => {
    const reasons = [];
    if (hasOwner(type)) reasons.push(ownedBy(organizations));
    if (!isRoot(type)) reasons.push({ _organization: { $in: organizations } });
    start[type] = await find(db, type, { $or: reasons });
  }));
  const found = await walk(db, start, (type, docs) => flat(RESOURCES.map(child =>
    parentsOf(child).filter(parent => parent.type === type).map(parent => [child, parent.listedIn
      ? { id: { $in: flat(docs.map(doc => idsAt(doc, parent.listedIn))) } }
      : pointsTo(parent.refersTo, docs.map(doc => doc.id))]))));
  const visible = {};
  RESOURCES.forEach(type => { visible[type] = new Set(found[type].keys()); });
  return visible;
}

/**
 * Every reason a resource belongs to someone: one list of organizations for each root that
 * contains it, for each owner it names itself and for each draft on the way up. A root
 * without an owner gives an empty list.
 */
async function claimsOn(db, type, doc) {
  const containers = await walk(db, { [type]: [doc] }, (current, docs) => parentsOf(current).map(parent => [parent.type, parent.listedIn
    ? pointsTo(parent.listedIn, docs.map(d => d.id).filter(id => id !== undefined))
    : { id: { $in: flat(docs.map(d => idsAt(d, parent.refersTo))) } }]));
  const claims = [];
  for (const current of RESOURCES) {
    for (const found of containers[current].values()) {
      if (isRoot(current) || (hasOwner(current) && ownersOf(found).length > 0)) claims.push(ownersOf(found));
      if (!isRoot(current) && found._organization) claims.push(found._organization);
    }
  }
  return claims;
}

const belongsTo = (claims, organizations) => claims.some(claim => overlaps(claim, organizations));
const belongsOnlyTo = (claims, organizations) => claims.length > 0 && claims.every(claim => overlaps(claim, organizations));

/** Removes the references to stored resources that the organizations may not see. */
async function withoutHiddenReferences(db, type, docs, visible) {
  const hidden = {};
  const attributes = Object.entries(OWNERSHIP[type] ? referencesOf(type) : {});
  for (const [attribute, target] of attributes) {
    const ids = flat(docs.map(doc => idsAt(doc, attribute))).filter(id => !visible[target].has(id));
    // A reference to something that is not stored here hides nothing, so it stays
    const stored = ids.length > 0 ? await find(db, target, { id: { $in: ids } }, []) : [];
    hidden[attribute] = new Set(stored.map(doc => doc.id));
  }
  return docs.map(doc => {
    const clean = Object.assign({}, doc);
    for (const [attribute] of attributes) {
      const name = nameOf(attribute);
      if (hidden[attribute].size === 0 || clean[name] === undefined) continue;
      const shown = item => !hidden[attribute].has(idOf(referenceIn(attribute, item)));
      if (Array.isArray(clean[name])) clean[name] = clean[name].filter(shown);
      else if (!shown(clean[name])) delete clean[name];
    }
    return clean;
  });
}

/**
 * Checks what a caller limited to some organizations wants to store.
 * @param {Object} old - the stored resource, when it is changed rather than created
 * @returns the payload to store
 */
async function checkWrite(db, type, payload, old, organizations) {
  const result = Object.assign({}, payload);
  const visible = await resourcesOf(db, organizations);

  // A reference can bring another resource into the caller's data, or put this one into
  // someone else's. The answer is the same whether the target is hidden or does not exist.
  for (const [attribute, target] of Object.entries(referencesOf(type))) {
    const name = nameOf(attribute);
    if (payload[name] === undefined) continue;
    const before = old ? idsAt(old, attribute) : [];
    const refused = idsAt(payload, attribute).filter(id => !visible[target].has(id) && !before.includes(id));
    if (refused.length > 0) {
      throw new TError(TErrorEnum.INVALID_BODY_FIELD, `${attribute}: no ${target} with id ${refused.join(', ')} found`);
    }
    // The caller was not shown the hidden references, so replacing the list must not drop them
    if (old && Array.isArray(old[name]) && Array.isArray(payload[name])) {
      const shown = (await withoutHiddenReferences(db, type, [old], visible))[0][name];
      const sent = idsAt(payload, attribute);
      const kept = old[name].filter(item => !shown.includes(item) && !sent.includes(idOf(referenceIn(attribute, item))));
      result[name] = payload[name].concat(kept);
    }
  }

  if (hasOwner(type) && (!old || payload.relatedParty !== undefined)) {
    const outside = doc => ownersOf(doc).filter(id => !organizations.includes(id)).sort().join();
    if (outside(payload) !== (old ? outside(old) : '')) {
      throw new TError(TErrorEnum.ACCESS_DENIED, `Your role does not cover the organization that relatedParty names as ${OWNER_ROLE}`);
    }
    if (isRoot(type) && !overlaps(ownersOf(payload), organizations)) {
      throw new TError(TErrorEnum.ACCESS_DENIED,
        `relatedParty must name an Organization that your role covers, with the role ${OWNER_ROLE}`);
    }
  }

  if (!isRoot(type) && !(old && old._organization)) {
    if (organizations.length === 1) {
      result._organization = organizations;
    } else if (!old && !belongsTo(await claimsOn(db, type, payload), organizations)) {
      const ways = (hasOwner(type) ? ['relatedParty'] : []).concat(parentsOf(type).map(parent => parent.refersTo).filter(Boolean));
      throw new TError(TErrorEnum.INVALID_BODY, 'Your role covers several organizations, ' + (ways.length === 0
        ? `and a ${type} cannot say which one it is for. Create it with a role for one organization`
        : `so the ${type} must say which one it is for, through ${ways.join(' or ')}`));
    }
  }
  return result;
}

module.exports = { RESOURCES, resourcesOf, claimsOn, belongsTo, belongsOnlyTo, withoutHiddenReferences, checkWrite };
