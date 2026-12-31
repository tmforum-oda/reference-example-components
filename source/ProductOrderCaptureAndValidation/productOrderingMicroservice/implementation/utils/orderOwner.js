'use strict';

const {ALL_ORGANIZATIONS} = require('./rolePermissions');
const {OWNER_ROLE} = require('./ownership');
const {TError, TErrorEnum} = require('./errorUtils');

/**
 * Who owns an order. When access is checked, the owner is the organization of the user who places the
 * order, and it never changes. Nobody can choose it, because that would let a user of one organization
 * place an order for another. A request can leave the owner out, or name the right one.
 */
const isOwner = party => (party.role || '').toLowerCase() === OWNER_ROLE.toLowerCase();

function withOwners(relatedParty, owners) {
  const parties = relatedParty || [];
  const right = party => /^organization$/i.test(party['@referredType'] || '') && owners.some(owner => owner.id === party.id);
  if (parties.some(party => isOwner(party) && !right(party))) {
    throw new TError(TErrorEnum.ACCESS_DENIED,
      `relatedParty cannot name another ${OWNER_ROLE}. An order belongs to the organization of the user who places it`);
  }
  // The other parties, such as the customer, are the caller's to choose
  return parties.filter(party => !isOwner(party)).concat(owners);
}

/** The related parties of a new order, with the organization of the caller as its owner. */
function forNewOrder(req, relatedParty) {
  if (!req.access) return relatedParty; // access is not checked, so the caller is not known
  const { organizations } = req.access;
  if (organizations === ALL_ORGANIZATIONS || organizations.length !== 1) {
    throw new TError(TErrorEnum.ACCESS_DENIED,
      'An order belongs to the organization of the user who places it, so your role must cover exactly one organization');
  }
  return withOwners(relatedParty, [{ id: organizations[0], role: OWNER_ROLE, '@referredType': 'Organization' }]);
}

/** The related parties of an order that is changed, with the owner that it has. */
function forChangedOrder(req, relatedParty, old) {
  if (!req.access || relatedParty === undefined) return relatedParty;
  return withOwners(relatedParty, (old.relatedParty || []).filter(isOwner));
}

module.exports = { forNewOrder, forChangedOrder };
