import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

// The identity provider that people sign in at. It can be any that supports OpenID Connect: everything that
// differs between providers is a setting, which the Canvas gives, or is in the provider's discovery document.
const TIMEOUT_MS = 10000;
const SETTINGS_MS = 10 * 1000;

const withoutSlash = (url) => url.replace(/\/+$/, '');
const strings = (value) => [].concat(value ?? []).filter((item) => typeof item === 'string');

/** A name on the path can have dots itself, such as https://example.com/roles, so the longest name goes first. */
function claimAt(value, name) {
  if (value === null || typeof value !== 'object') return undefined;
  if (Object.hasOwn(value, name)) return value[name];
  for (let dot = name.lastIndexOf('.'); dot > 0; dot = name.lastIndexOf('.', dot - 1)) {
    const first = name.slice(0, dot);
    const found = Object.hasOwn(value, first) ? claimAt(value[first], name.slice(dot + 1)) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The claims of a token, or null if only the component can read it. OAuth 2.0 lets access tokens have any format. */
export function claimsOf(token) {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return claims && typeof claims === 'object' ? claims : null;
  } catch { return null; }
}

/**
 * @param {string} issuer - the provider's issuer, exactly as in the "iss" of its ID tokens
 * @param {string} [internalUrl] - the issuer at the address where this server reaches it, if that differs
 * @param {object} [endpoints] - authorization, token and endSession, if they are not to be read from the discovery document
 * @param {string} [rolesClaim] - the claim with a person's roles in this interface. Dots lead into nested claims
 * @param {string} [settingsDir] - where the Canvas's identity settings of this component are, with a file for each one
 */
export function createIdentityProvider({ issuer, internalUrl, endpoints: given = {}, rolesClaim, settingsDir }) {
  const internal = internalUrl && withoutSlash(internalUrl) !== withoutSlash(issuer) ? withoutSlash(internalUrl) : null;
  let discovered;
  let claim = { until: 0 };

  /**
   * Calls the provider. If this server reaches it at another address than browsers do, the Host header has the
   * public name, as behind a gateway, because a provider can put that name in its tokens.
   */
  function request(url, { method = 'GET', headers, body } = {}) {
    const target = new URL(url);
    const isInternal = internal && `${withoutSlash(target.href)}/`.startsWith(`${internal}/`);
    return new Promise((resolve, reject) => {
      const req = (target.protocol === 'https:' ? https : http).request(target, {
        method, agent: false, headers: { Accept: 'application/json', ...headers, ...(isInternal && { Host: new URL(issuer).host }) },
      }, async (res) => {
        try { resolve({ status: res.statusCode, text: Buffer.concat(await res.toArray()).toString() }); } catch (error) { reject(error); }
      });
      req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end(body);
    });
  }

  /** https://openid.net/specs/openid-connect-discovery-1_0.html */
  async function readDocument() {
    const url = `${internal || withoutSlash(issuer)}/.well-known/openid-configuration`;
    const { status, text } = await request(url);
    let document;
    try { document = JSON.parse(text); } catch { /* reported below */ }
    if (status !== 200 || !document?.authorization_endpoint || !document.token_endpoint) throw new Error(`there is no discovery document at ${url}`);
    if (document.issuer !== issuer) throw new Error(`the discovery document at ${url} is of ${document.issuer} and not ${issuer}`);
    return document;
  }

  function discover() {
    // A failed read is not kept.
    discovered ??= readDocument().catch((error) => { discovered = null; throw error; });
    return discovered;
  }

  const inside = (url) => (internal && url.startsWith(`${withoutSlash(issuer)}/`) ? internal + url.slice(withoutSlash(issuer).length) : url);

  return {
    issuer,
    request,

    /** Where to sign in, get tokens and sign out. A provider can have no address to sign out. */
    async endpoints() {
      if (given.authorization && given.token) return { ...given, secretInBody: true };
      const document = await discover();
      const methods = document.token_endpoint_auth_methods_supported;
      return {
        authorization: given.authorization || document.authorization_endpoint,
        token: given.token || inside(document.token_endpoint),
        endSession: given.endSession || document.end_session_endpoint,
        // Without a list, only the header is sure to work.
        secretInBody: Boolean(methods?.includes('client_secret_post')),
      };
    },

    /**
     * The claim with the roles, or undefined if nobody said which one it is. OpenID Connect has no claim for them.
     * The Canvas can write its settings after this server has started, or change them.
     */
    rolesClaim() {
      if (rolesClaim) return rolesClaim;
      if (Date.now() >= claim.until) {
        claim = { until: Date.now() + SETTINGS_MS };
        try { claim.name = fs.readFileSync(path.join(settingsDir, 'roles_claim'), 'utf8').trim(); } catch { /* there is none yet */ }
      }
      return claim.name || undefined;
    },
  };
}

/** The roles in a set of claims. */
export const rolesIn = (claims, rolesClaim) => (rolesClaim ? strings(claimAt(claims, rolesClaim)) : []);
