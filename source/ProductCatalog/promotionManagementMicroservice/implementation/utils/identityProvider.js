'use strict';

const axios = require('axios');
const fs = require('fs');
const path = require('path');

/**
 * How to use the identity provider of the Canvas, which can be any OpenID Connect provider.
 *
 * The Canvas creates a client for the component there, and describes how to use it in a ConfigMap,
 * which the chart mounts at IDENTITY_DIR with a file for each setting. An environment variable
 * overrides a file, for a Canvas that does not write the ConfigMap.
 */
const DIR = process.env.IDENTITY_DIR || '/var/run/config/identity';
const OVERRIDES = {
  issuer: process.env.AUTHORIZATION_ISSUER, // accepted values of the "iss" claim, separated with commas
  discovery_url: process.env.OIDC_DISCOVERY_URL, // if it is not at <issuer>/.well-known/openid-configuration
  jwks_uri: process.env.AUTHORIZATION_JWKS_URL, // these two: if they are not the ones in the discovery document
  token_endpoint: process.env.COMPONENT_CLIENT_TOKEN_URL,
  audience: process.env.AUTHORIZATION_AUDIENCE, // the value that the "aud" claim must contain
  roles_claim: process.env.AUTHORIZATION_ROLES_CLAIM, // see rolesIn in accessToken.js
  scope: process.env.COMPONENT_CLIENT_SCOPE // to ask for in a token for this component
};
const SETTINGS_MS = 10000;
const TIMEOUT_MS = 3000;
const RETRY_AFTER_MS = 5000;

let settings; // { values: a promise, until: when to read the files again }
const documents = new Map(); // by address: { document: a promise, until: when to try again }

async function readSettings() {
  const values = {};
  await Promise.all(Object.entries(OVERRIDES).map(async ([name, override]) => {
    // A file that is not there is a setting without a value. The Canvas writes them after the pod has started
    const value = override || await fs.promises.readFile(path.join(DIR, name), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    values[name] = value.trim();
  }));
  const issuers = values.issuer.split(',').map(issuer => issuer.trim()).filter(Boolean);
  return {
    issuers,
    discoveryUrl: values.discovery_url || (issuers[0] && issuers[0].replace(/\/$/, '') + '/.well-known/openid-configuration'),
    jwksUrl: values.jwks_uri,
    tokenUrl: values.token_endpoint,
    audience: values.audience || process.env.COMPONENT_NAME,
    rolesClaim: values.roles_claim || 'roles',
    scope: values.scope
  };
}

/** The settings. They are read again after a while, because they can appear or change while the pod runs. */
function getSettings() {
  if (!settings || Date.now() >= settings.until) settings = { values: readSettings(), until: Date.now() + SETTINGS_MS };
  return settings.values;
}

async function readDocument(url) {
  let data;
  try {
    ({ data } = await axios.get(url, { timeout: TIMEOUT_MS }));
  } catch (error) {
    throw new Error('the identity provider could not be read at ' + url + ': ' + error.message);
  }
  if (!data || !data.issuer || !data.jwks_uri || !data.token_endpoint) {
    throw new Error('there is no OpenID Connect discovery document at ' + url);
  }
  return data;
}

/** The provider's discovery document: https://openid.net/specs/openid-connect-discovery-1_0.html. It is read once. */
function discover(url) {
  if (!url) return Promise.reject(new Error('the Canvas has not described the identity provider yet'));
  const known = documents.get(url);
  if (known && Date.now() < known.until) return known.document;

  const entry = { until: Infinity };
  entry.document = readDocument(url).catch(error => {
    entry.until = Date.now() + RETRY_AFTER_MS; // so that an outage does not delay every call
    throw error;
  });
  documents.set(url, entry);
  return entry.document;
}

/** What is needed to check a token. Throws if it is not known yet. */
async function tokenRules() {
  const { issuers, discoveryUrl, jwksUrl, audience, rolesClaim } = await getSettings();
  const rules = { audience, rolesClaim };
  if (jwksUrl && issuers.length > 0) return { ...rules, issuers, jwksUrl };
  // The provider can have another name in the cluster, where other components sign in
  const { issuer, jwks_uri: discovered } = await discover(discoveryUrl);
  return { ...rules, issuers: [...issuers, issuer], jwksUrl: jwksUrl || discovered };
}

/**
 * Where the component signs in, and whether its credentials go in the body or in a header. Null if
 * nothing is known about the provider. Throws if the provider cannot be read.
 */
async function tokenEndpoint() {
  const { discoveryUrl, tokenUrl } = await getSettings();
  if (tokenUrl) return { url: tokenUrl, inBody: true };
  if (!discoveryUrl) return null;
  const { token_endpoint: url, token_endpoint_auth_methods_supported: methods } = await discover(discoveryUrl);
  return { url, inBody: (methods || []).includes('client_secret_post') }; // without a list, only the header is sure to work
}

/** The scope to ask for in a token for this component itself, if the provider needs one. */
const ownScope = async () => (await getSettings()).scope;

module.exports = { tokenRules, tokenEndpoint, ownScope };
