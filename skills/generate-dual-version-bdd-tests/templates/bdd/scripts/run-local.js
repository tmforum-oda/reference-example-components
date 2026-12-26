'use strict';

// Runs cucumber-js against the docker-compose containers (docker-compose.yaml):
//   node scripts/run-local.js --profile smoke
// Environment variables that are already set win over these defaults.

const { spawnSync } = require('child_process');
const path = require('path');
const SUITE = require('../bdd.config.json');

const ENV = SUITE.envPrefix || SUITE.api;
const COMPONENT = `r1-${SUITE.componentName}`;
const local = SUITE.local || {};
const ports = Object.assign({ v4: 18084, v5: 18085, metrics: 14000 }, local.ports);
const defaults = {};
for (const v of SUITE.versions || ['v4', 'v5']) {
  defaults[`${ENV}_${v.toUpperCase()}_BASE_URL`] = `http://localhost:${ports[v]}/${COMPONENT}${SUITE.basePaths[v]}`;
}
defaults[SUITE.metricsEnv || `${ENV}_METRICS_URL`] = `http://localhost:${ports.metrics}/${COMPONENT}/metrics`;
const env = Object.assign({}, defaults, process.env);
const cli = path.join(__dirname, '..', 'node_modules', '@cucumber', 'cucumber', 'bin', 'cucumber-js');
const r = spawnSync(process.execPath, [cli].concat(process.argv.slice(2)), { stdio: 'inherit', env, cwd: path.join(__dirname, '..') });
process.exit(r.status === null ? 1 : r.status);
