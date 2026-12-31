'use strict';

const {TError, TErrorEnum} = require('./errorUtils');

/**
 * Works out which organization a TMF633 or TMF657 resource belongs to. Both APIs have a copy of
 * this file, and they read each other's resources in the database that they share.
 *
 * TMF633 v4 has relatedParty on ServiceCatalog and ServiceSpecification only, and TMF657 v4 has none. The owner is the
 * related party with the role "Owner" that refers to an Organization. Everything else takes its
 * organization from the catalog that contains it:
 *
 *   ServiceCatalog > ServiceCategory (and its sub-categories) > ServiceCandidate > ServiceSpecification
 *     > ServiceLevelSpecification > ServiceLevelObjective
 *
 * A resource that is created before it is linked to a catalog carries the organization of its
 * creator in _organization, which is never sent to clients.
 */
const CATALOG = 'ServiceCatalog', CATEGORY = 'ServiceCategory',
      CANDIDATE = 'ServiceCandidate', SPECIFICATION = 'ServiceSpecification',
      LEVEL = 'ServiceLevelSpecification', OBJECTIVE = 'ServiceLevelObjective';
const RESOURCES = [CATALOG, CATEGORY, CANDIDATE, SPECIFICATION, LEVEL, OBJECTIVE];
const HAS_OWNER = [CATALOG, SPECIFICATION];

// The attributes that refer to another of these resources
const REFERENCES = {
  [CATALOG]: { category: CATEGORY },
  [CATEGORY]: { category: CATEGORY, serviceCandidate: CANDIDATE, parentId: CATEGORY },
  [CANDIDATE]: { category: CATEGORY, serviceSpecification: SPECIFICATION },
  [SPECIFICATION]: { serviceSpecRelationship: SPECIFICATION, serviceLevelSpecification: LEVEL },
  [LEVEL]: { relatedServiceLevelObjective: OBJECTIVE },
  [OBJECTIVE]: {}
};

// The TMF657 resources belong to whatever refers to them
const USED_BY = {
  [LEVEL]: { type: SPECIFICATION, attribute: 'serviceLevelSpecification', fields: ['relatedParty', '_organization'] },
  [OBJECTIVE]: { type: LEVEL, attribute: 'relatedServiceLevelObjective', fields: ['_organization'] }
};

const asList = value => (value === undefined || value === null ? [] : [].concat(value));
const idOf = reference => (typeof reference === 'object' ? reference.id : reference);
const idsOf = references => asList(references).map(idOf).filter(id => id !== undefined);
const overlaps = (a, b) => a.some(value => b.includes(value));

/** The ids of the organizations that a catalog or specification names as its owner. */
function ownersOf(doc) {
  return asList(doc.relatedParty)
    .filter(party => /^owner$/i.test(party.role || '') && /^organization$/i.test(party['@referredType'] || ''))
    .map(party => party.id);
}

const ownedBy = organizations => ({
  relatedParty: { $elemMatch: { id: { $in: organizations }, role: /^owner$/i, '@referredType': /^organization$/i } }
});

function find(db, type, criteria, fields) {
  const projection = { _id: 0, id: 1 };
  fields.forEach(field => { projection[field] = 1; });
  return db.collection(type).find(criteria, { projection }).toArray();
}

/** Follows the links from the given categories until there are no new ones. */
async function walkCategories(start, next) {
  const seen = new Map();
  let level = start;
  while (level.length > 0) {
    level = level.filter(category => !seen.has(category.id));
    level.forEach(category => seen.set(category.id, category));
    if (level.length > 0) level = await next(level);
  }
  return [...seen.values()];
}

/** The ids of everything that belongs to the organizations, by resource type. */
async function resourcesOf(db, organizations) {
  const drafts = { _organization: { $in: organizations } };
  const categoryFields = ['category', 'serviceCandidate'];

  const catalogs = await find(db, CATALOG, ownedBy(organizations), ['category']);
  const listed = [].concat(...catalogs.map(catalog => idsOf(catalog.category)));
  const roots = await find(db, CATEGORY, { $or: [{ id: { $in: listed } }, drafts] }, categoryFields);
  const categories = await walkCategories(roots, parents => find(db, CATEGORY, { $or: [
    { id: { $in: [].concat(...parents.map(parent => idsOf(parent.category))) } },
    { parentId: { $in: parents.map(parent => parent.id) } }
  ] }, categoryFields));
  const categoryIds = categories.map(category => category.id);

  const candidates = await find(db, CANDIDATE, { $or: [
    { id: { $in: [].concat(...categories.map(category => idsOf(category.serviceCandidate))) } },
    { 'category.id': { $in: categoryIds } },
    drafts
  ] }, ['serviceSpecification']);

  const specifications = await find(db, SPECIFICATION, { $or: [
    { id: { $in: [].concat(...candidates.map(candidate => idsOf(candidate.serviceSpecification))) } },
    ownedBy(organizations),
    drafts
  ] }, ['serviceLevelSpecification']);

  const levels = await find(db, LEVEL, { $or: [
    { id: { $in: [].concat(...specifications.map(specification => idsOf(specification.serviceLevelSpecification))) } },
    drafts
  ] }, ['relatedServiceLevelObjective']);

  const objectives = await find(db, OBJECTIVE, { $or: [
    { id: { $in: [].concat(...levels.map(level => idsOf(level.relatedServiceLevelObjective))) } },
    drafts
  ] }, []);

  const ids = docs => new Set(docs.map(doc => doc.id));
  return {
    [CATALOG]: ids(catalogs), [CATEGORY]: ids(categories), [CANDIDATE]: ids(candidates),
    [SPECIFICATION]: ids(specifications), [LEVEL]: ids(levels), [OBJECTIVE]: ids(objectives)
  };
}

/**
 * Every reason a resource belongs to someone: one list of organizations for each catalog that
 * contains it, for each owner it names itself and for each draft on the way up. A catalog
 * without an owner gives an empty list.
 */
async function claimsOn(db, type, doc) {
  if (type === CATALOG) return [ownersOf(doc)];

  const claims = [];
  const claimDrafts = docs => docs.filter(d => d._organization).forEach(d => claims.push(d._organization));
  claimDrafts([doc]);

  if (USED_BY[type]) {
    const { type: userType, attribute, fields } = USED_BY[type];
    const users = await find(db, userType, { [attribute + '.id']: doc.id }, fields);
    return claims.concat(...await Promise.all(users.map(user => claimsOn(db, userType, user))));
  }

  let candidates = type === CANDIDATE ? [doc] : [];
  if (type === SPECIFICATION) {
    if (ownersOf(doc).length > 0) claims.push(ownersOf(doc));
    candidates = await find(db, CANDIDATE, { 'serviceSpecification.id': doc.id }, ['category', '_organization']);
    claimDrafts(candidates);
  }

  const categoryFields = ['parentId', '_organization'];
  const start = type === CATEGORY ? [doc] : await find(db, CATEGORY, { $or: [
    { id: { $in: [].concat(...candidates.map(candidate => idsOf(candidate.category))) } },
    { 'serviceCandidate.id': { $in: candidates.map(candidate => candidate.id) } }
  ] }, categoryFields);
  const categories = await walkCategories(start, children => find(db, CATEGORY, { $or: [
    { id: { $in: [].concat(...children.map(child => idsOf(child.parentId))) } },
    { 'category.id': { $in: children.map(child => child.id) } }
  ] }, categoryFields));
  claimDrafts(categories.filter(category => category.id !== doc.id));

  const catalogs = await find(db, CATALOG, { 'category.id': { $in: categories.map(category => category.id) } }, ['relatedParty']);
  catalogs.forEach(catalog => claims.push(ownersOf(catalog)));
  return claims;
}

const belongsTo = (claims, organizations) => claims.some(claim => overlaps(claim, organizations));
const belongsOnlyTo = (claims, organizations) => claims.length > 0 && claims.every(claim => overlaps(claim, organizations));

/** Removes the references to stored resources that the organizations may not see. */
async function withoutHiddenReferences(db, type, docs, visible) {
  const hidden = {};
  const attributes = Object.entries(REFERENCES[type] || {});
  for (const [attribute, target] of attributes) {
    const ids = [].concat(...docs.map(doc => idsOf(doc[attribute]))).filter(id => !visible[target].has(id));
    // A reference to something that is not stored here hides nothing, so it stays
    const stored = ids.length > 0 ? await find(db, target, { id: { $in: ids } }, []) : [];
    hidden[attribute] = new Set(stored.map(doc => doc.id));
  }
  return docs.map(doc => {
    const clean = Object.assign({}, doc);
    for (const [attribute] of attributes) {
      if (hidden[attribute].size === 0 || clean[attribute] === undefined) continue;
      if (Array.isArray(clean[attribute])) clean[attribute] = clean[attribute].filter(ref => !hidden[attribute].has(idOf(ref)));
      else if (hidden[attribute].has(idOf(clean[attribute]))) delete clean[attribute];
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

  // A reference can bring another resource into the caller's catalog, or put this one into
  // someone else's. The answer is the same whether the target is hidden or does not exist.
  for (const [attribute, target] of Object.entries(REFERENCES[type])) {
    if (payload[attribute] === undefined) continue;
    const before = old ? idsOf(old[attribute]) : [];
    const refused = idsOf(payload[attribute]).filter(id => !visible[target].has(id) && !before.includes(id));
    if (refused.length > 0) {
      throw new TError(TErrorEnum.INVALID_BODY_FIELD, `${attribute}: no ${target} with id ${refused.join(', ')} found`);
    }
    // The caller was not shown the hidden references, so replacing the list must not drop them
    if (old && Array.isArray(old[attribute]) && Array.isArray(payload[attribute])) {
      const shown = (await withoutHiddenReferences(db, type, [old], visible))[0][attribute];
      const kept = old[attribute].filter(ref => !shown.includes(ref) && !idsOf(payload[attribute]).includes(idOf(ref)));
      result[attribute] = payload[attribute].concat(kept);
    }
  }

  if (HAS_OWNER.includes(type) && (!old || payload.relatedParty !== undefined)) {
    const outside = doc => ownersOf(doc).filter(id => !organizations.includes(id)).sort().join();
    if (outside(payload) !== (old ? outside(old) : '')) {
      throw new TError(TErrorEnum.ACCESS_DENIED, 'Your role does not cover the organization that relatedParty names as Owner');
    }
    if (type === CATALOG && !overlaps(ownersOf(payload), organizations)) {
      throw new TError(TErrorEnum.ACCESS_DENIED,
        'relatedParty must name an Organization that your role covers, with the role Owner');
    }
  }

  if (type !== CATALOG && !(old && old._organization)) {
    if (organizations.length === 1) {
      result._organization = organizations;
    } else if (!old && !belongsTo(await claimsOn(db, type, payload), organizations)) {
      throw new TError(TErrorEnum.INVALID_BODY, 'Your role covers several organizations, ' + (USED_BY[type]
        ? 'and a ' + type + ' cannot say which one it is for. Create it with a role for one organization'
        : 'so the ' + type + ' must say which one it is for, through ' + (type === SPECIFICATION ? 'relatedParty' : 'its parent category')));
    }
  }
  return result;
}

module.exports = { RESOURCES, resourcesOf, claimsOn, belongsTo, belongsOnlyTo, withoutHiddenReferences, checkWrite };
