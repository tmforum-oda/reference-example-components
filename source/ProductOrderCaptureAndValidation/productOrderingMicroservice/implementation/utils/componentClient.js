'use strict';

const axios = require('axios');
const fs = require('fs');
const path = require('path');

const identityProvider = require('./identityProvider');

/**
 * Lets the component call other APIs as itself, with the client credentials grant of OAuth 2.0. The
 * Canvas registers a client for every component at the identity provider, and writes the client's id
 * and secret to a Kubernetes Secret, which the chart mounts at COMPONENT_CLIENT_DIR. The API that is
 * called decides what the roles of that client allow.
 *
 * Some providers need a scope that says which API the token is for. Without one, the token is for
 * the component's own APIs. If the Canvas has not described the provider (identityProvider.js), the
 * component does not sign in, and its calls have no token.
 */
const SECRET_DIR = process.env.COMPONENT_CLIENT_DIR || '/var/run/secrets/component-client';
const TIMEOUT_MS = 3000;
const RENEW_BEFORE_MS = 30000;
const RETRY_AFTER_MS = 5000;

const signedIn = new Map(); // by scope: { token: a promise of the Authorization header, until: when to sign in again }

/** The client's id and secret. Read every time: the Secret can appear after the pod has started, and it can change. */
async function credentials() {
  try {
    const [id, secret] = await Promise.all(['client_id', 'client_secret'].map(name => fs.promises.readFile(path.join(SECRET_DIR, name), 'utf8')));
    return { id: id.trim(), secret: secret.trim() };
  } catch (error) {
    throw new Error('the credentials of the component could not be read: ' + error.message);
  }
}

async function signIn(entry, scope) {
  const { id, secret } = await credentials();
  const endpoint = await identityProvider.tokenEndpoint();
  if (!endpoint) throw new Error('the Canvas has not described the identity provider yet');
  const { url, inBody } = endpoint;
  const form = new URLSearchParams({ grant_type: 'client_credentials' });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (scope) form.set('scope', scope);
  if (inBody) {
    form.set('client_id', id);
    form.set('client_secret', secret);
  } else {
    // RFC 6749 section 2.3.1: form-encoded first
    const encode = value => new URLSearchParams({ v: value }).toString().slice(2);
    headers.Authorization = 'Basic ' + Buffer.from(encode(id) + ':' + encode(secret)).toString('base64');
  }
  let data;
  try {
    ({ data } = await axios.post(url, form.toString(), { timeout: TIMEOUT_MS, headers }));
  } catch (error) {
    // Never pass on the error itself, which holds the secret. The code says what was wrong, such as invalid_scope
    const code = error.response && error.response.data && error.response.data.error;
    throw new Error('the component could not sign in at ' + url + ': ' + error.message + (typeof code === 'string' ? ' (' + code + ')' : ''));
  }
  if (!data || !data.access_token) throw new Error('the component got no token from ' + url);
  entry.until = Date.now() + (Number(data.expires_in) || 0) * 1000 - RENEW_BEFORE_MS;
  return 'Bearer ' + data.access_token;
}

/**
 * The Authorization header with the component's own token. Throws if it cannot sign in.
 * @param {string} [scope] - the scope of the API that it is for, if that is not the component's own
 */
async function authorization(scope) {
  scope = scope || await identityProvider.ownScope();
  const current = signedIn.get(scope);
  if (current && Date.now() < current.until) return current.token;

  const entry = { until: Infinity };
  entry.token = signIn(entry, scope).catch(error => {
    entry.until = Date.now() + RETRY_AFTER_MS; // so that an outage does not delay every call
    throw error;
  });
  signedIn.set(scope, entry);
  return entry.token;
}

/**
 * Calls another component's API with the component's own token. If it cannot sign in, the call has
 * no token, and an API that checks tokens refuses it.
 * @param {Object} config - as for axios.request
 * @param {string} [scope] - the scope of the API that it calls, if the provider needs one
 */
async function request(config, scope) {
  let header;
  try {
    header = await authorization(scope);
  } catch (error) {
    console.log('utils/componentClient/request :: calling without a token: ' + error.message);
    return axios.request(config);
  }
  const send = value => axios.request({ ...config, headers: { ...config.headers, Authorization: value } });
  try {
    return await send(header);
  } catch (error) {
    if (!error.response || error.response.status !== 401) throw error;
    // The token may be older than a role that the client was given since. A new one has that role.
    for (const [key, entry] of signedIn) if (await entry.token.catch(() => null) === header) signedIn.delete(key);
    return send(await authorization(scope));
  }
}

module.exports = { authorization, credentials, request };
