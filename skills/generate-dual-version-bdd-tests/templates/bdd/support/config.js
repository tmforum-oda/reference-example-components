'use strict';

// Test configuration: what the API is (bdd.config.json, made by make_bdd_config.py and
// reviewed) and where it runs (environment variables, see README.md).

const SUITE = require('../bdd.config.json');

const API = SUITE.api;                              // 'TMF620'
const ENV = SUITE.envPrefix || API;                 // prefix of the environment variables
const VERSIONS = SUITE.versions || ['v4', 'v5'];
const RESOURCES = Object.keys(SUITE.resources);

// Path segment of each resource per API version (a resource renamed in v5 has two)
const RESOURCE_PATHS = {};
for (const v of VERSIONS) {
  RESOURCE_PATHS[v] = {};
  for (const r of RESOURCES) RESOURCE_PATHS[v][r] = SUITE.resources[r][v] && SUITE.resources[r][v].path;
}

// Deletion order for cleanup: things that refer to others go first.
const CLEANUP_ORDER = SUITE.cleanupOrder || RESOURCES.slice().reverse();

// The attribute a resource is named by (the test run id goes there; lists filter on it)
function nameAttr(resource) {
  return (SUITE.resources[resource] && SUITE.resources[resource].nameAttr) || 'name';
}

function stripTrailingSlash(url) {
  return url.replace(/\/+$/, '');
}

function isLocalHost(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
  } catch (e) {
    return false;
  }
}

function loadConfig(env) {
  env = env || process.env;
  const gateway = stripTrailingSlash(env.CANVAS_GATEWAY_URL || 'https://localhost');
  const releaseName = env.RELEASE_NAME || 'r1';
  const componentName = env.COMPONENT_NAME || `${releaseName}-${SUITE.componentName}`;
  const baseUrls = {};
  for (const v of VERSIONS) {
    baseUrls[v] = stripTrailingSlash(env[`${ENV}_${v.toUpperCase()}_BASE_URL`] || `${gateway}/${componentName}${SUITE.basePaths[v]}`);
  }
  // The local Canvas gateway uses a self-signed certificate, so certificate checks
  // are off by default for localhost only. Set <ENV>_TLS_INSECURE to override.
  const tlsInsecure = env[`${ENV}_TLS_INSECURE`] !== undefined
    ? env[`${ENV}_TLS_INSECURE`] === 'true'
    : VERSIONS.every(v => isLocalHost(baseUrls[v]));
  const metricsEnv = SUITE.metricsEnv || `${ENV}_METRICS_URL`;
  return {
    baseUrls,
    metricsUrl: env[metricsEnv] ? stripTrailingSlash(env[metricsEnv]) : `${gateway}/${componentName}/metrics`,
    metricsEnv,
    accessToken: env[`${ENV}_ACCESS_TOKEN`] || undefined,
    tlsInsecure,
    requestTimeoutMs: parseInt(env[`${ENV}_TIMEOUT_MS`] || '15000', 10),
    keepData: env[`${ENV}_KEEP_DATA`] === 'true',
    debug: env.DEBUG_LOGS === 'true'
  };
}

function resourceUrl(config, version, resource, id) {
  if (!RESOURCE_PATHS[version]) throw new Error(`Unknown ${API} API version '${version}' (expected ${VERSIONS.join(' or ')})`);
  const segment = RESOURCE_PATHS[version][resource];
  if (!segment) throw new Error(`Unknown ${API} resource '${resource}' (expected one of ${RESOURCES.join(', ')})`);
  return `${config.baseUrls[version]}/${segment}${id ? '/' + encodeURIComponent(id) : ''}`;
}

module.exports = { SUITE, API, ENV, VERSIONS, RESOURCES, RESOURCE_PATHS, CLEANUP_ORDER, nameAttr, loadConfig, resourceUrl, isLocalHost };
