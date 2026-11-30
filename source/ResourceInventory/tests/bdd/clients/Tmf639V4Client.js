'use strict';

// Test client 1: TMF639 v4 paths and payload shapes (bdd.config.json resources.*.v4).
// Create bodies are what the scenario gives, plus what the v4 create schema requires
// beyond the name; the service fills in id, href, @type and any default. Plain JSON PATCH (merge semantics).

const { Tmf639Client } = require('./Tmf639Client');
const { SUITE } = require('../support/config');

class Tmf639V4Client extends Tmf639Client {
  constructor(deps) {
    super('v4', deps);
    // The generated v4 services' own errors ({code: 24, ...}) predate the TMF Error
    // schema, so error bodies are not checked unless bdd.config.json names a schema.
    this.errorSchema = (SUITE.errorSchemas && SUITE.errorSchemas.v4) || undefined;
  }

  // The attributes the v4 create schema requires beyond the name
  // (bdd.config.json resources.*.v4.defaults, reviewed); given values win
  build(resource, attributes) {
    const r = SUITE.resources[resource] && SUITE.resources[resource].v4;
    return Object.assign({}, r && r.defaults, attributes);
  }
}

module.exports = { Tmf639V4Client };
