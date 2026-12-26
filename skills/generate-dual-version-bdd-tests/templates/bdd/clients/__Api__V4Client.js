'use strict';

// Test client 1: @@API@@ v4 paths and payload shapes (bdd.config.json resources.*.v4).
// Create bodies are what the scenario gives; the service fills in id, href, @type and
// any default. Plain JSON PATCH (merge semantics).

const { @@Api@@Client } = require('./@@Api@@Client');
const { SUITE } = require('../support/config');

class @@Api@@V4Client extends @@Api@@Client {
  constructor(deps) {
    super('v4', deps);
    // The generated v4 services' own errors ({code: 24, ...}) predate the TMF Error
    // schema, so error bodies are not checked unless bdd.config.json names a schema.
    this.errorSchema = (SUITE.errorSchemas && SUITE.errorSchemas.v4) || undefined;
  }

  build(resource, attributes) {
    return Object.assign({}, attributes);
  }
}

module.exports = { @@Api@@V4Client };
