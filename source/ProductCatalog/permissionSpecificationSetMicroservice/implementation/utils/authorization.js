'use strict';

const jose = require('jose');

const mongoUtils = require('./mongoUtils');
const {createTokenValidator} = require('./accessToken');
const componentClient = require('./componentClient');
const {TError, TErrorEnum, sendError} = require('./errorUtils');

/**
 * Role-based access to the TMF672 API, which holds what every role of the component may do.
 *
 * AUTHORIZATION_MODE is "off" (the default), "log", which records what enforcing would do
 * without refusing anything, or "enforce".
 *
 * Only the role in AUTHORIZATION_ADMIN_ROLE can change permission sets, because whoever can
 * change them can give any role any access. Everyone can read the sets of their own roles, and
 * a permission with the function PermissionSpecificationSet and the action Read or ReadWrite
 * allows reading them all. The component's own client can read them all too, and needs no role: its
 * other APIs look up what the listeners of their events may see.
 */
const RESOURCE = 'PermissionSpecificationSet';
const MODES = ['off', 'log', 'enforce'];
const mode = process.env.AUTHORIZATION_MODE || 'off';
if (!MODES.includes(mode)) throw new Error('AUTHORIZATION_MODE must be one of ' + MODES.join(', '));

const enforcing = mode === 'enforce';
const adminRole = process.env.AUTHORIZATION_ADMIN_ROLE;
let validateToken;

if (mode !== 'off') {
  const required = name => {
    if (!process.env[name]) throw new Error(name + ' is required when AUTHORIZATION_MODE is ' + mode);
    return process.env[name];
  };
  validateToken = createTokenValidator(isOwnToken);
}
console.log('authorization: mode is ' + mode);

/**
 * Whether a valid token belongs to the component itself, and not to a person who signed in through
 * its client. Providers mark this in different ways, so the component signs in too, and compares:
 * an issuer never gives two callers the same subject.
 */
async function isOwnToken({ iss, sub }, client) {
  try {
    if (client && client !== (await componentClient.credentials()).id) return false; // saves signing in
    const own = jose.decodeJwt((await componentClient.authorization()).replace('Bearer ', ''));
    return own.iss === iss && own.sub === sub;
  } catch (error) {
    console.log('authorization: could not tell whether the caller is the component itself: ' + error.message);
    return false;
  }
}

const pathOf = req => req.originalUrl.split('?')[0];

/**
 * The only requests that need no token. Everything else does, whether or not a route matches it.
 *  - The API description and its pages.
 *  - Registering a listener, because the Canvas registers one without a token. eventContent
 *    limits what the listeners receive.
 *  - The listener operations, which accept events and do nothing with them.
 */
function isOpen(req, basePath) {
  const path = pathOf(req);
  if (req.method === 'OPTIONS') return true;
  if (req.method === 'GET' || req.method === 'HEAD') {
    return [basePath, basePath + '/', '/api-docs', '/docs'].includes(path) || path.startsWith('/docs/');
  }
  return req.method === 'POST' && (path === basePath + '/hub' || path.startsWith(basePath + '/listener/'));
}

/** Whether a stored permission allows reading the permission sets. */
function allowsReading(permission) {
  if (permission.function !== RESOURCE) return false;
  const action = String(permission.action || '').toLowerCase();
  if (!['read', 'readwrite'].includes(action)) return false;
  // Permission sets cannot be limited, so a permission with a limit must not be read as one without
  return (permission.specificationCharacteristic || []).length === 0;
}

/** The path of the permission sets, or of one of them. */
function isPermissionSets(path, basePath) {
  const collection = basePath + '/permissionSpecificationSet';
  return path === collection || path.startsWith(collection + '/');
}

/** Finds the sets of these roles. A set without an involvementRole is for the role with its name. */
function setsOf(roles) {
  return { $or: [
    { involvementRole: { $in: roles } },
    { involvementRole: { $in: [null, ''] }, name: { $in: roles } } // null also matches a set that has none
  ] };
}

/** Throws if the request is not allowed. Sets req.ownSetsOnly if the caller may only read their own roles' sets. */
async function authorize(req, basePath) {
  const caller = await validateToken(req.headers.authorization);
  req.caller = caller;
  if (adminRole && caller.roles.includes(adminRole)) return;

  const denied = new TError(TErrorEnum.ACCESS_DENIED, 'Your roles do not allow this operation');
  if (req.method !== 'GET' && req.method !== 'HEAD') throw denied;

  if (isPermissionSets(pathOf(req), basePath) && await caller.isComponent()) return;

  let sets;
  try {
    const db = await mongoUtils.connect();
    sets = await db.collection(RESOURCE).find(setsOf(caller.roles)).toArray();
  } catch (error) {
    console.error('authorization: could not read the permission sets: ' + error);
    throw new TError(TErrorEnum.SERVICE_UNAVAILABLE, 'The permissions of the role could not be read');
  }
  if (sets.some(set => (set.permissionSpecification || []).some(allowsReading))) return;
  if (!isPermissionSets(pathOf(req), basePath)) throw denied;
  req.ownSetsOnly = true;
}

/** Limits a database query to the sets that the caller may read. */
function readable(req, criteria) {
  return enforcing && req.ownSetsOnly ? { $and: [criteria, setsOf(req.caller.roles)] } : criteria;
}

/** Middleware for every request. It must come before everything that reads or changes data. */
function middleware(basePath) {
  return (req, res, next) => {
    if (mode === 'off' || isOpen(req, basePath)) return next();

    authorize(req, basePath).then(() => {
      log(req, req.ownSetsOnly ? 'allowed for the sets of the caller\'s own roles' : 'allowed');
      next();
    }, error => {
      refuse(req, res, error, next);
    });
  };
}

/** Answers with the error, or only logs it and goes on if access is not enforced. */
function refuse(req, res, error, next) {
  if (!(error instanceof TError)) {
    console.error('authorization: error=' + error);
    error = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, 'The request could not be authorized');
  }
  log(req, 'refused with ' + error.status + ' (' + error.message + ')');
  if (!enforcing) return next();
  if (error.status === 401) {
    res.setHeader('WWW-Authenticate', 'Bearer' + (req.headers.authorization ? ' error="invalid_token"' : ''));
  }
  sendError(res, error);
}

/**
 * Middleware for the entry point of the API. It sets req.offers, a function that says whether to
 * show an operation to the caller: everything to the administrator role, and reading to others,
 * who can all read the sets of their own roles. Without a token there are none, and an invalid
 * token is refused.
 */
function entrypoint(basePath) {
  return (req, res, next) => {
    if (!enforcing) return next();
    if (!req.headers.authorization) {
      req.offers = () => false;
      return next();
    }
    validateToken(req.headers.authorization).then(caller => {
      req.caller = caller;
      log(req, 'allowed');
      const administrator = Boolean(adminRole) && caller.roles.includes(adminRole);
      req.offers = (path, method) => (administrator ? !path.startsWith('/listener/')
        : method.toUpperCase() === 'GET' && isPermissionSets(basePath + path, basePath));
      next();
    }).catch(error => refuse(req, res, error, next));
  };
}

// Never logs the token, or the query, which can hold data
function log(req, outcome) {
  const { client, subject, roles } = req.caller || { roles: [] };
  console.log('authorization: ' + JSON.stringify({
    mode, method: req.method, path: pathOf(req), client, subject, roles, outcome
  }));
}

const EVENT_ATTRIBUTES = ['id', 'href', 'name', 'involvementRole', '@type', '@baseType'];

/**
 * What to tell the listeners. Anyone can register one, so when access is enforced they learn
 * which role changed, which is what the Canvas needs, and not what the role may do.
 */
function eventContent(event) {
  if (!enforcing) return event;
  const result = {};
  Object.keys(event).forEach(entity => {
    result[entity] = {};
    EVENT_ATTRIBUTES.filter(name => event[entity][name] !== undefined)
      .forEach(name => { result[entity][name] = event[entity][name]; });
  });
  return result;
}

module.exports = { middleware, entrypoint, readable, eventContent };
