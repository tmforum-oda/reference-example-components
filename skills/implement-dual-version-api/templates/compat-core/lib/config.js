'use strict';

// Loads the API-specific settings (compat.config.json) and rules (rules/index.js) of
// this copy of compat-core. Both are written by implement-dual-version-api from the
// reviewed compatibility matrix; nothing in lib/ names a TM Forum API.
//
// COMPAT_CONFIG (a file) and COMPAT_RULES (a module) override the defaults, for tests.

const path = require('path');

const ROOT = path.join(__dirname, '..');
const config = require(process.env.COMPAT_CONFIG || path.join(ROOT, 'compat.config.json'));

const API = config.api;                                  // e.g. TMF620
const PREFIX = `${API}-COMPAT-`;

// '422-V4ONLY-ATTR' -> 'TMF620-COMPAT-422-V4ONLY-ATTR'
function code(suffix) { return PREFIX + suffix; }

let rules;
// The rules module requires lib/, so it is loaded on first use, not at require time.
function loadRules() {
  if (!rules) rules = require(process.env.COMPAT_RULES || path.join(ROOT, config.rules || 'rules'));
  return rules;
}

// Rules of one resource, in order; '*' rules apply to every resource.
function rulesFor(resource) {
  const r = loadRules();
  return (r['*'] || []).concat(r[resource] || []);
}

// Every rule once, for the hooks that depend on a schema rather than a resource.
function allRules() {
  const r = loadRules();
  const seen = new Set();
  const out = [];
  for (const list of Object.values(r)) for (const rule of list) if (!seen.has(rule)) { seen.add(rule); out.push(rule); }
  return out;
}

module.exports = { ROOT, config, API, PREFIX, code, rulesFor, allRules };
