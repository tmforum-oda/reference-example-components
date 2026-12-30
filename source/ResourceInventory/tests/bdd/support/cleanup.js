'use strict';

const { CLEANUP_ORDER } = require('./config');

// Orders created resources for deletion: dependants first (bdd.config.json
// cleanupOrder: a resource that refers to others goes before them), newest first
// within a type (so a child goes before its parent).
function cleanupPlan(created) {
  return CLEANUP_ORDER.flatMap(type => created.filter(r => r.resource === type).reverse());
}

module.exports = { cleanupPlan };
