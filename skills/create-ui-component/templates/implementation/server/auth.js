import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { accessInLinks, allAccess } from './access.js';
import { tlsFor } from './dependencies.js';
import { claimsOf, rolesIn } from './identityProvider.js';
import { addressOf, createLog, reasonIn, sentWith, span } from './log.js';
import { callDuration, refusedCalls, signIns } from './metrics.js';
import { outgoing } from './tracing.js';

// Sign-in with the OpenID Connect authorization code flow and PKCE, at any provider. The tokens stay in
// this server's memory. The browser only holds a cookie with a random session id.
const LOGIN_MS = 10 * 60 * 1000;
const MAX_LOGINS = 1000;
const REFRESH_BEFORE_MS = 30 * 1000;
// For a provider that does not say how long its tokens last. How long a refresh token lasts is not in the standard.
const DEFAULT_TOKEN_S = 5 * 60;
const IDLE_S = 30 * 60;
// How long the interface keeps what a person may do.
const ACCESS_MS = 10 * 1000;
const ACCESS_TIMEOUT_MS = 3000;
// How long the log of a session that ended stays readable, so that the panel can show why.
const ENDED_MS = 10 * 60 * 1000;
// The component accepts a token for 5 seconds after it expires. Longer than this means that it does not check.
const UNCHECKED_AFTER_MS = 10 * 1000;
const NO_ACCESS = Object.freeze({});

const random = () => crypto.randomBytes(32).toString('base64url');
const formEncoded = (value) => new URLSearchParams({ value }).toString().slice('value='.length);
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('base64url');

export class AuthError extends Error {
  constructor(status, reason, message) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

/**
 * The first cookie of each name counts. Browsers send the one with the longest path first, so that is this
 * interface's own, and not one from another copy of it at the root of the same host, on any port.
 */
function cookiesOf(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((part) => {
    const at = part.indexOf('=');
    return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
  }).reverse());
}

function getText(url, options) {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).get(url, { agent: false, timeout: ACCESS_TIMEOUT_MS, ...options }, async (res) => {
      try { resolve({ status: res.statusCode, text: Buffer.concat(await res.toArray()).toString() }); } catch (error) { reject(error); }
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/** What a token says, for the log panel. The signature is left out, so that this cannot be used as a token. */
function decoded(token) {
  try {
    const [header, claims] = token.split('.', 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
    return { header, claims };
  } catch { return undefined; } // the component decides whether a token is good, and the panel can do without this
}

/**
 * Whether a token is meant for a component. A provider can leave out the components where the person has no role, and
 * a component answers 401 to a token for others. Unlike an expired token, signing in again does not change that.
 */
const isFor = (token, component) => [].concat(claimsOf(token)?.aud ?? []).includes(component);

/**
 * @param {object} model - the components and their APIs, from model.js
 * @param {object} connection - where they are, from dependencies.js
 * @param {string} cookieName - the start of the names of the cookies. Browsers share cookies between the ports of a host
 * @param {object} provider - the identity provider, from identityProvider.js
 * @param {string} [scope] - what to ask for. Some providers need a scope for the components, or one for refresh tokens
 * @param {string} [prompt] - "consent" for a provider that only gives refresh tokens after asking the person
 * @param {string} publicUrl - where browsers reach this interface, without the base path
 * @param {string} [requiredRole] - the role that a person needs to use the interface at all
 */
export function createAuth({
  provider, scope = 'openid profile', prompt, clientId, clientSecret, publicUrl, prefix = '', requiredRole, model, connection, cookieName,
}) {
  const SESSION_COOKIE = `${cookieName}_session`;
  const LOGIN_COOKIE = `${cookieName}_login`;
  const home = `${new URL(publicUrl).origin}${prefix}`;
  const redirectUri = `${home}/auth/callback`;
  const secure = home.startsWith('https:') ? '; Secure' : '';
  const logins = new Map();
  const sessions = new Map();

  /** The session of a request, if it has not ended. */
  function current(req) {
    const session = sessions.get(cookiesOf(req)[SESSION_COOKIE]);
    return session && !session.ended ? session : null;
  }

  /** Forgets the tokens and keeps the log for a while. */
  function end(session) {
    Object.assign(session, { ended: true, accessToken: null, refreshToken: null, idToken: null, expires: Date.now() + ENDED_MS });
  }

  const cookie = (name, value, maxAge) => `${name}=${value}; Path=${prefix}/; HttpOnly; SameSite=Lax${secure}${maxAge === undefined ? '' : `; Max-Age=${maxAge}`}`;

  /** An address of the provider with more in its query. It can have a query of its own. */
  function withQuery(address, fields) {
    const url = new URL(address);
    for (const [name, value] of Object.entries(fields)) url.searchParams.set(name, value);
    return url.href;
  }

  function redirect(res, location, cookies = []) {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': cookies });
    res.end();
  }

  /** Asks the provider for tokens. The error says whether it refused, or could not answer. */
  async function tokenRequest(fields) {
    const { token: url, secretInBody } = await provider.endpoints();
    const inHeader = clientSecret && !secretInBody;
    const body = new URLSearchParams({ ...(!inHeader && { client_id: clientId }), ...(clientSecret && secretInBody && { client_secret: clientSecret }), ...fields }).toString();
    const call = outgoing('POST', `identity provider token ${fields.grant_type}`, new URL(url).hostname);
    let status = 0;
    let text;
    try {
      ({ status, text } = await provider.request(url, {
        method: 'POST', body,
        headers: {
          ...call.headers, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body),
          ...(inHeader && { Authorization: `Basic ${Buffer.from([clientId, clientSecret].map(formEncoded).join(':')).toString('base64')}` }),
        },
      }));
    } finally {
      call.end(status);
    }
    let answer;
    try { answer = JSON.parse(text); } catch { answer = {}; }
    if (status === 200 && answer.access_token) return answer;
    throw Object.assign(new Error(`${status} ${answer.error || ''} ${answer.error_description || ''}`), {
      refused: [400, 401].includes(status), status, reason: answer.error_description || answer.error,
    });
  }

  function keepTokens(session, answer) {
    const now = Date.now();
    session.log.tokens += 1;
    session.token = session.log.tokens;
    session.accessToken = answer.access_token;
    session.refreshToken = answer.refresh_token || session.refreshToken; // a provider only sends one if it changes
    session.idToken = answer.id_token || session.idToken;
    const lasts = Number(answer.expires_in ?? DEFAULT_TOKEN_S);
    session.accessExpires = now + lasts * 1000;
    session.refreshExpires = answer.refresh_expires_in ? now + answer.refresh_expires_in * 1000 : null;
    session.expires = session.refreshExpires ?? now + (lasts + (session.refreshToken ? IDLE_S : 0)) * 1000;
    session.access = {}; // the roles can have changed
  }

  /** The person's own roles in this interface. A provider can put them in the ID token or in the access token. */
  const mayUse = (session) => !requiredRole
    || [session.idToken, session.accessToken].some((token) => rolesIn(claimsOf(token), provider.rolesClaim()).includes(requiredRole));

  function lifetimes(session) {
    const refreshToken = session.refreshExpires ? `, and the refresh token for ${span(session.refreshExpires - Date.now())}` : '';
    return `Token ${session.token} is valid for ${span(session.accessExpires - Date.now())}${refreshToken}.`;
  }

  async function login(req, res, query) {
    let address;
    try { address = (await provider.endpoints()).authorization; } catch (error) {
      console.error(`Nobody can sign in: ${error.message}`);
      signIns.inc({ result: 'failed' });
      return redirect(res, `${home}/?signin=failed`);
    }
    const now = Date.now();
    for (const [key, pending] of logins) if (pending.expires < now || logins.size >= MAX_LOGINS) logins.delete(key);
    const [key, state, nonce, verifier] = [random(), random(), random(), random()];
    const page = query.get('return') || '';
    logins.set(key, { state, nonce, verifier, page: page.startsWith('#/') ? page : '', started: now, expires: now + LOGIN_MS });
    return redirect(res, withQuery(address, {
      response_type: 'code', scope, client_id: clientId, redirect_uri: redirectUri, state, nonce,
      code_challenge: sha256(verifier), code_challenge_method: 'S256', ...(prompt && { prompt }),
    }), [cookie(LOGIN_COOKIE, key, LOGIN_MS / 1000)]);
  }

  async function callback(req, res, query) {
    const key = cookiesOf(req)[LOGIN_COOKIE];
    const pending = logins.get(key);
    logins.delete(key);
    try {
      if (!pending || pending.expires < Date.now()) throw new Error('no sign-in was started in this browser, or it took too long');
      if (query.get('state') !== pending.state) throw new Error('the state does not match');
      if (!query.get('code')) throw new Error(`the identity provider answered ${query.get('error')}`);
      const started = Date.now();
      const answer = await tokenRequest({
        grant_type: 'authorization_code', code: query.get('code'), redirect_uri: redirectUri, code_verifier: pending.verifier,
      });
      // The token came straight from the provider, so its claims are checked and not its signature.
      // The component checks the signature of the access token on every request.
      const id = claimsOf(answer.id_token);
      if (!id) throw new Error('there is no ID token');
      if (id.iss !== provider.issuer) throw new Error(`the token was issued by ${id.iss} and not ${provider.issuer}`);
      if (![].concat(id.aud).includes(clientId) || id.nonce !== pending.nonce) throw new Error('the token is for another sign-in');

      const oldId = cookiesOf(req)[SESSION_COOKIE];
      const old = sessions.get(oldId);
      sessions.delete(oldId);
      const now = Date.now();
      for (const [key, { expires }] of sessions) if (expires < now) sessions.delete(key);
      const session = { name: id.name || id.preferred_username || id.sub, subject: id.sub, log: createLog() };
      // The same person signing in again keeps their log. Anyone else starts with an empty one.
      if (old && old.subject === session.subject) Object.assign(session, { log: old.log, letExpire: old.letExpire });
      const { authorization, token } = await provider.endpoints();
      session.log.add({
        to: 'identityProvider', method: 'GET', url: addressOf(authorization), result: 'Redirect', time: pending.started,
        text: 'The browser was sent to the identity provider to sign in.',
      });
      keepTokens(session, answer);
      session.log.add({
        to: 'identityProvider', method: 'POST', url: addressOf(token), status: 200, started,
        text: `The interface exchanged the sign-in code for a token. ${lifetimes(session)}`,
      });
      if (requiredRole && !provider.rolesClaim()) console.error('Nobody can use the interface: the Canvas has not said which claim holds the roles');
      const sessionId = random();
      sessions.set(sessionId, session);
      signIns.inc({ result: mayUse(session) ? 'succeeded' : 'without_role' });
      redirect(res, `${home}/${pending.page}`, [cookie(SESSION_COOKIE, sessionId), cookie(LOGIN_COOKIE, '', 0)]);
    } catch (error) {
      console.error(`Sign-in failed: ${error.message}`);
      signIns.inc({ result: 'failed' });
      redirect(res, `${home}/?signin=failed`, [cookie(LOGIN_COOKIE, '', 0)]);
    }
  }

  async function logout(req, res) {
    const key = cookiesOf(req)[SESSION_COOKIE];
    const session = current(req);
    sessions.delete(key);
    // Without an address to sign out, the person stays signed in at the provider.
    const { endSession } = session ? await provider.endpoints().catch(() => ({})) : {};
    const url = endSession
      ? withQuery(endSession, { client_id: clientId, id_token_hint: session.idToken, post_logout_redirect_uri: `${home}/` })
      : `${home}/`;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) });
    res.end(JSON.stringify({ url }));
  }

  async function refresh(session) {
    const started = Date.now();
    const left = session.accessExpires - started;
    const old = `token ${session.token}, which ${left > 0 ? `had ${span(left)} left` : `expired ${span(-left)} ago`}`;
    if (!session.refreshToken) { // the person did not get one, so the session is as long as the token
      if (left <= 0) end(session);
      return;
    }
    const call = { to: 'identityProvider', method: 'POST', started };
    try {
      call.url = addressOf((await provider.endpoints()).token);
      const answer = await tokenRequest({ grant_type: 'refresh_token', refresh_token: session.refreshToken });
      if (session.ended) return;
      keepTokens(session, answer);
      session.log.add({ ...call, status: 200, text: `The interface used its refresh token to replace ${old}. ${lifetimes(session)}` });
    } catch (error) {
      if (!error.refused) {
        console.error(`The identity provider could not be reached: ${error.message}`);
        session.log.add({ ...call, status: error.status, result: 'No answer', rejected: true, text: `The identity provider did not replace ${old}. ${error.status ? 'It could not handle the request.' : 'It could not be reached.'}` });
        throw new AuthError(502, 'Sign-in service unreachable', 'The sign-in service could not be reached.');
      }
      session.log.add({ ...call, status: error.status, rejected: true, text: `The identity provider refused to replace ${old}: ${error.reason || 'no reason given'}. The session has ended.` });
      end(session); // signed out at the provider, or idle for too long
    }
  }

  /** Gets a new token once, however many requests are waiting for it. */
  async function renew(session) {
    session.refreshing ??= refresh(session).finally(() => { session.refreshing = null; });
    await session.refreshing;
    return !session.ended;
  }

  /** After the component rejected a token: true if there is a newer one to try with. */
  async function renewAfter(session, rejectedToken) {
    if (session.ended) return false;
    if (session.accessToken !== rejectedToken) return true; // another request already did it
    if (!session.letExpire && session.accessExpires > Date.now()) return false; // not rejected for its age
    return renew(session);
  }

  /** Stops letting tokens expire if the component accepts them anyway. Otherwise a session could outlive the provider's. */
  function accepted(session, sentLeft) {
    if (!session.letExpire || sentLeft > -UNCHECKED_AFTER_MS) return false;
    session.letExpire = false;
    return true;
  }

  /** Whether a component refused a token because the person has no role there. */
  const hasNoRole = (status, token, left, component) => status === 401 && left > 0 && !isFor(token, connection.parts[component].component);

  /**
   * Reads what the person may do from the component, with their own token, and once more if only that token had
   * expired. It is null when the component does not let them do anything, which is not an error.
   */
  async function read(session, api, mayRetry = true) {
    const { key, title, component, componentTitle } = api;
    const url = `${connection.parts[component].upstreams[key].replace(/\/+$/, '')}/`;
    const what = `the entry point of the ${title}`;
    const { accessToken } = session;
    const left = session.accessExpires - Date.now();
    const sent = sentWith(session.token, left);
    const call = { to: component, method: 'GET', url: addressOf(url), started: Date.now() };
    const outgoingCall = outgoing('GET', `${key} entry point`, new URL(url).hostname);
    let status = 0;
    let text;
    try {
      ({ status, text } = await getText(url, { headers: { ...outgoingCall.headers, Authorization: `Bearer ${accessToken}` }, ...tlsFor(url, connection.localGatewayUrl) }));
    } catch (error) {
      session.log.add({ ...call, result: 'No answer', rejected: true, text: `The interface could not read ${what}. ${sent}` });
      throw error;
    } finally {
      outgoingCall.end(status);
      callDuration.observe({ api: key, method: 'GET', status }, (Date.now() - call.started) / 1000);
      if (status === 401 || status === 403) refusedCalls.inc({ by: 'component', api: key });
    }
    if (status === 403 || hasNoRole(status, accessToken, left, component)) {
      const why = status === 403 ? 'your roles there allow nothing' : 'you have no role there, so your token is not meant for it';
      session.log.add({ ...call, status, noPermission: true, text: `You don’t have permission to use ${componentTitle}: ${why}. ${sent}` });
      return null;
    }
    if (status !== 200) {
      const reason = reasonIn(text).replace(/\.$/, '') || `status ${status}`;
      session.log.add({ ...call, status, rejected: true, text: `${componentTitle} rejected the call for ${what}: ${reason}. ${sent}` });
      if (status === 401 && mayRetry && await renewAfter(session, accessToken)) return read(session, api, false);
      throw new Error(`status ${status}`);
    }
    const unchecked = accepted(session, left) ? ` ${componentTitle} accepted it anyway, so it is not checking tokens. The interface renews them early again.` : '';
    session.log.add({ ...call, status, text: `The interface read ${what}, to work out what you may do. ${sent}${unchecked}` });
    return JSON.parse(text);
  }

  /** What a session may do with the resources of an API. Its requests share the answer for a while. */
  async function accessToApi(session, key) {
    const api = model.apis[key];
    if (!api.entryPoint) return allAccess(api.resources);
    const known = session.access[key];
    if (!known || Date.now() > known.expires) {
      const answer = read(session, api).then((entryPoint) => {
        if (!entryPoint) return NO_ACCESS;
        const { _links: links } = entryPoint;
        if (!links) throw new Error('it is not an entry point');
        return accessInLinks(links, api.resources);
      });
      const entry = { answer, expires: Date.now() + ACCESS_MS };
      session.access[key] = entry;
      // A failed read is not kept.
      answer.catch(() => { if (session.access[key] === entry) delete session.access[key]; });
    }
    try {
      return await session.access[key].answer;
    } catch (error) {
      if (session.ended) throw new AuthError(401, 'Not signed in', 'Your sign-in has ended.');
      console.error(`What a person may do could not be read from the ${api.title} of ${api.componentTitle}: ${error.message}`);
      throw new AuthError(503, 'Permissions unavailable', `What you may do could not be read from ${api.componentTitle}.`);
    }
  }

  /** What the log panel shows. It must not renew the token, or watching would keep a session alive. */
  function sendLog(req, res, query) {
    const session = sessions.get(cookiesOf(req)[SESSION_COOKIE]);
    const live = session && !session.ended;
    if (live && req.method === 'POST') session.letExpire = query.get('letExpire') === 'true';
    const body = session ? {
      entries: session.log.after(Number(query.get('after')) || 0),
      letExpire: Boolean(session.letExpire),
      ...(live && { token: { number: session.token, left: session.accessExpires - Date.now(), decoded: decoded(session.accessToken) } }),
    } : { entries: [] };
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  return {
    home,

    /** Answers /auth/... and returns false for anything else. */
    async handle(req, res, pathname, query) {
      if (pathname === '/auth/login' && req.method === 'GET') await login(req, res, query);
      else if (pathname === '/auth/callback' && req.method === 'GET') await callback(req, res, query);
      else if (pathname === '/auth/logout' && req.method === 'POST') await logout(req, res);
      else if (pathname === '/auth/log' && ['GET', 'POST'].includes(req.method)) sendLog(req, res, query);
      else return false;
      return true;
    },

    /**
     * The session of a request, or null. Its token is renewed when it is about to expire, unless the
     * person chose to let tokens expire.
     */
    async session(req) {
      const session = current(req);
      if (!session) return null;
      if (session.accessExpires - Date.now() >= REFRESH_BEFORE_MS || session.letExpire) return session;
      return await renew(session) ? session : null;
    },

    requiredRole,
    /** Whether a person has the role to use the interface at all. It says nothing about the components. */
    mayUse,
    sessions: () => [...sessions.values()].filter(({ ended, expires }) => !ended && expires > Date.now()).length,

    renewAfter,
    accepted,
    hasNoRole,

    accessToApi,

    /**
     * What a session may do with every type of resource. A component that does not say, or is not
     * connected, gives no access, and does not stop the others. "noPermission" has the ones that refuse the person.
     */
    async accessOf(session) {
      const access = {};
      const problems = {};
      const noPermission = [];
      await Promise.all(model.components.filter(({ key }) => !connection.parts[key].problem).map(async ({ key, apis }) => {
        try {
          const parts = await Promise.all(apis.map((api) => accessToApi(session, api)));
          Object.assign(access, ...parts);
          if (parts.every((part) => part === NO_ACCESS)) noPermission.push(key);
        } catch (error) {
          if (error.status !== 503) throw error;
          problems[key] = error.message;
        }
      }));
      return { access, problems, noPermission };
    },
  };
}
