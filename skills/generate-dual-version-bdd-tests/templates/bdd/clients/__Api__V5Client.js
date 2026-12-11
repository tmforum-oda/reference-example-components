'use strict';

// Test client 2: @@API@@ v5 paths and payload shapes (bdd.config.json resources.*.v5):
// @type on every object. Create bodies are FVOs: the builder adds @type and the
// attributes the v5 *_FVO schema requires (resources.*.v5.defaults, and lastUpdate
// where resources.*.v5.lastUpdate is true). PATCH uses application/merge-patch+json;
// MVOs require @type too.

const { @@Api@@Client } = require('./@@Api@@Client');
const { SUITE, RESOURCES } = require('../support/config');

const v5 = r => SUITE.resources[r].v5 || {};
const TYPES = {};
const REQUIRED_DEFAULTS = {};
const HAS_LAST_UPDATE = [];
for (const r of RESOURCES) {
  TYPES[r] = v5(r).type || v5(r).schema;
  REQUIRED_DEFAULTS[r] = v5(r).defaults || {};
  if (v5(r).lastUpdate) HAS_LAST_UPDATE.push(r);
}

class @@Api@@V5Client extends @@Api@@Client {
  constructor(deps) {
    super('v5', deps);
    this.errorSchema = (SUITE.errorSchemas && SUITE.errorSchemas.v5) || 'Error';
  }

  build(resource, attributes) {
    const body = Object.assign({ '@type': TYPES[resource] }, REQUIRED_DEFAULTS[resource], attributes);
    if (HAS_LAST_UPDATE.indexOf(resource) >= 0 && body.lastUpdate === undefined) body.lastUpdate = new Date().toISOString();
    return body;
  }

  patchContentType() { return 'application/merge-patch+json'; }

  shapePatch(resource, body) {
    if (body && typeof body === 'object' && !Array.isArray(body) && body['@type'] === undefined) {
      return Object.assign({ '@type': TYPES[resource] }, body);
    }
    return body;
  }
}

module.exports = { @@Api@@V5Client, TYPES };
