'use strict';

const jose = require('jose');

const identityProvider = require('./identityProvider');
const {TError, TErrorEnum} = require('./errorUtils');

/**
 * Validates the access tokens that an OpenID Connect provider issues, and reads the roles that
 * they grant on this component. Everything that differs between providers is configuration.
 */

// Only signatures made with the issuer's private key. This rules out "none" and shared secrets.
const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512'];
const CLOCK_TOLERANCE_SECONDS = 5;

// Errors that say the token is at fault. Any other error means that it could not be checked.
const TOKEN_ERRORS = ['ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID', 'ERR_JWS_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JOSE_NOT_SUPPORTED'];

/** A name on the path can have dots itself, such as https://example.com/roles, so the longest name goes first. */
function claimAt(value, path) {
  if (value === null || typeof value !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(value, path)) return value[path];
  for (let dot = path.lastIndexOf('.'); dot > 0; dot = path.lastIndexOf('.', dot - 1)) {
    const name = path.slice(0, dot);
    const found = Object.prototype.hasOwnProperty.call(value, name) ? claimAt(value[name], path.slice(dot + 1)) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * OpenID Connect does not say which claim holds the roles, so its name is configured. It is the
 * name of a claim, or a path with dots into nested claims.
 */
function rolesIn(payload, rolesClaim) {
  const roles = claimAt(payload, rolesClaim);
  return (Array.isArray(roles) ? roles : [roles]).filter(role => typeof role === 'string');
}

/**
 * The rules for a valid token come from identityProvider.js.
 * @param {Function} [isOwnToken] - says whether a valid token belongs to the component itself, which
 *   then needs no audience, because some providers leave a client out of the audience of its own tokens
 */
function createTokenValidator(isOwnToken) {
  let known = {};

  async function keysAt(url) {
    if (known.url !== url) known = { url, keys: jose.createRemoteJWKSet(new URL(url)) };
    return known.keys;
  }

  return async function validate(authorization) {
    if (!authorization) throw new TError(TErrorEnum.MISSING_CREDENTIALS, 'An access token is required');
    const match = /^Bearer +([^\s]+)$/i.exec(authorization);
    if (!match) throw new TError(TErrorEnum.INVALID_CREDENTIALS, 'The Authorization header must hold a Bearer token');

    let payload, rules;
    try {
      rules = await identityProvider.tokenRules();
      ({ payload } = await jose.jwtVerify(match[1], await keysAt(rules.jwksUrl), {
        issuer: rules.issuers,
        algorithms: ALGORITHMS,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['exp', 'sub']
      }));
    } catch (error) {
      if (error.code === 'ERR_JWT_EXPIRED') throw new TError(TErrorEnum.EXPIRED_CREDENTIALS, 'The access token has expired');
      if (TOKEN_ERRORS.includes(error.code)) {
        console.log('accessToken: token refused: ' + error.message);
        throw new TError(TErrorEnum.INVALID_CREDENTIALS, 'The access token is not valid for this component');
      }
      console.log('accessToken: could not check the token' + (rules ? ' with the keys at ' + rules.jwksUrl : '') + ': ' + error.message);
      throw new TError(TErrorEnum.SERVICE_UNAVAILABLE, 'The access token could not be checked');
    }
    // Only azp is in OpenID Connect, and client_id in RFC 9068. The others are common
    const client = payload.azp || payload.client_id || payload.appid || payload.cid;
    const isComponent = async () => Boolean(isOwnToken) && isOwnToken(payload, client);

    if (![].concat(payload.aud || []).includes(rules.audience) && !await isComponent()) {
      console.log('accessToken: token refused: it is for another audience');
      throw new TError(TErrorEnum.INVALID_CREDENTIALS, 'The access token is not valid for this component');
    }
    // An ID token has the same signature, but is not meant for calling APIs. The audience refuses
    // most of them, and OpenID Connect defines these hashes only for ID tokens
    if (payload.at_hash || payload.c_hash) {
      throw new TError(TErrorEnum.INVALID_CREDENTIALS, 'An ID token is not an access token');
    }
    return { subject: payload.sub, client, isComponent, roles: rolesIn(payload, rules.rolesClaim) };
  };
}

module.exports = { createTokenValidator };
