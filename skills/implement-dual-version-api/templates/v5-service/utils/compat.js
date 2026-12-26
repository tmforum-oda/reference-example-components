'use strict';

// The compat package when this service runs beside the v4 API (dual running), or the
// v5-only stand-in (utils/standalone.js). Both give the handlers the same interface.

const { config } = require('./config');

function load() {
  if (!config.compatPackage) return require('./standalone');
  const compat = require(config.compatPackage);
  for (const [v5Def, r] of Object.entries(config.resources)) {
    if (!compat.RESOURCES[r.key]) throw new Error(`service.config.json: resource ${v5Def} (key ${r.key}) is not in ${config.compatPackage}`);
  }
  return compat;
}

const compat = load();
compat.DUAL = !!config.compatPackage;

module.exports = compat;
