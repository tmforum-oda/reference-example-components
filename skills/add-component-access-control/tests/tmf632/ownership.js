'use strict';

// For the skill's tests only: a simple rule for TMF632, not a recommendation for Party Management.
const OWNER_ROLE = 'Owner';
const OWNERSHIP = {
  Individual: { root: true },
  Organization: { root: true, references: {} }
};
module.exports = { OWNERSHIP, OWNER_ROLE };
