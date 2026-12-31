'use strict';

const {createTokenValidator} = require('./accessToken');
const componentClient = require('./componentClient');
const {createRoleLookup, ALL_ORGANIZATIONS} = require('./rolePermissions');
const scope = require('./organizationScope');
const {getResponseType} = require('./swaggerUtils');
const {TError, TErrorEnum, sendError} = require('./errorUtils');

/**
 * Role-based access to the API.
 *
 * AUTHORIZATION_MODE is "off" (the default), "log", which records what enforcing would do
 * without refusing anything, or "enforce".
 */
const MODES = ['off', 'log', 'enforce'];
const mode = process.env.AUTHORIZATION_MODE || 'off';
if (!MODES.includes(mode)) throw new Error('AUTHORIZATION_MODE must be one of ' + MODES.join(', '));

const enforcing = mode === 'enforce';
let validateToken, grantsFor;

if (mode !== 'off') {
  const required = name => {
    if (!process.env[name]) throw new Error(name + ' is required when AUTHORIZATION_MODE is ' + mode);
    return process.env[name];
  };
  validateToken = createTokenValidator();
  grantsFor = createRoleLookup(required('AUTHORIZATION_PERMISSIONS_URL'));
}
console.log('authorization: mode is ' + mode);

const HUB_PATH = /^\/hub(\/|$)/;
const LISTENER_PATH = /^\/listener\//;

/** Finds out who is calling and what their roles grant. */
async function identify(req) {
  const caller = await validateToken(req.headers.authorization);
  req.caller = caller;
  return { caller, grants: await grantsFor(caller.roles, req.headers.authorization) };
}

const actionOf = method => method.toUpperCase() === 'GET' ? 'Read' : 'ReadWrite';

/** Finds out who is calling and what they may do, or throws the error to answer with. */
async function authorize(req) {
  const { caller, grants } = await identify(req);
  const denied = new TError(TErrorEnum.ACCESS_DENIED, 'Your roles do not allow this operation');

  if (HUB_PATH.test(req.swagger.apiPath)) {
    if (grants.isEmpty()) throw denied;
    return { caller, grants };
  }
  const resource = getResponseType(req);
  const organizations = grants.organizations(resource, actionOf(req.method));
  if (!organizations) throw denied;
  return { caller, grants, organizations, limited: organizations !== ALL_ORGANIZATIONS };
}

/** Middleware that goes between swaggerMetadata and the validation of the request. */
function middleware(req, res, next) {
  // Without an operation there is no data to protect: the API description, its pages and unknown paths.
  // The listener operations accept events from other components and do nothing with them.
  if (mode === 'off' || !req.swagger || !req.swagger.operation || LISTENER_PATH.test(req.swagger.apiPath)) return next();

  authorize(req).then(access => {
    log(req, 'allowed' + (access.limited ? ' for organizations ' + access.organizations.join(', ') : ''));
    if (enforcing) req.access = access;
    next();
  }, error => {
    refuse(req, res, error, next);
  });
}

/** Answers with the error, or only logs it and goes on if access is not enforced. */
function refuse(req, res, error, next) {
  if (!(error instanceof TError)) {
    console.log('authorization: error=' + error);
    error = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, 'The request could not be authorized');
  }
  log(req, 'refused with ' + error.statusCode() + ' (' + error.message + ')');
  if (!enforcing) return next();
  if (error.statusCode() === 401) {
    res.setHeader('WWW-Authenticate', 'Bearer' + (error.code === TErrorEnum.MISSING_CREDENTIALS ? '' : ' error="invalid_token"'));
  }
  sendError(res, error);
}

/**
 * Middleware for the entry point of the API. It sets req.offers, a function that says whether to
 * show an operation to the caller: the ones on resources that their roles allow, and the hub if
 * they can change anything. Without a token there are none, and an invalid token is refused.
 */
function entrypoint(req, res, next) {
  if (!enforcing) return next();
  if (!req.headers.authorization) {
    req.offers = () => false;
    return next();
  }
  identify(req).then(({ grants }) => {
    log(req, 'allowed');
    req.offers = (path, method) => {
      if (LISTENER_PATH.test(path)) return false;
      if (HUB_PATH.test(path)) return grants.canWrite();
      return Boolean(grants.organizations(getResponseType({ swagger: { operationPath: ['paths', path] } }), actionOf(method)));
    };
    next();
  }).catch(error => refuse(req, res, error, next));
}

// Never logs the token, or the query, which can hold data
function log(req, outcome) {
  const { client, subject, roles } = req.caller || { roles: [] };
  console.log('authorization: ' + JSON.stringify({
    mode, method: req.method, path: req.url.split('?')[0], client, subject, roles, outcome
  }));
}

const isLimited = req => Boolean(req.access && req.access.limited);

/** Loads what a limited caller may see. Returns null for a caller without a limit. */
async function visibleTo(req, db) {
  return isLimited(req) ? scope.resourcesOf(db, req.access.organizations) : null;
}

/** Adds the caller's limit to a query, in a way that the caller's own filter cannot undo. */
function limitCriteria(type, criteria, visible) {
  if (!visible) return criteria;
  if (Object.keys(criteria).some(key => /^[$_]/.test(key))) {
    throw new TError(TErrorEnum.INVALID_QUERY_STRING_PARAMETER_VALUE, 'Filters cannot start with $ or _');
  }
  return { $and: [criteria, { id: { $in: [...visible[type]] } }] };
}

/** Removes references to what the caller may not see. */
async function redact(db, type, docs, visible) {
  return visible ? scope.withoutHiddenReferences(db, type, docs, visible) : docs;
}

/** Checks that a limited caller may change or delete a stored resource. */
async function checkStored(req, db, type, doc) {
  if (!isLimited(req)) return;
  const claims = await scope.claimsOn(db, type, doc);
  if (scope.belongsOnlyTo(claims, req.access.organizations)) return;
  const readable = req.access.grants.organizations(type, 'Read');
  if (readable === ALL_ORGANIZATIONS || scope.belongsTo(claims, readable)) {
    throw new TError(TErrorEnum.ACCESS_DENIED, 'This ' + type + ' also belongs to an organization that your role cannot change');
  }
  throw new TError(TErrorEnum.RESOURCE_NOT_FOUND, 'No resource with given id found');
}

/** Checks the content that a limited caller wants to store, and returns what to store. */
async function checkPayload(req, db, type, payload, old) {
  return isLimited(req) ? scope.checkWrite(db, type, payload, old, req.access.organizations) : payload;
}

/** What to remember about whoever registers a listener. */
function subscriberOf(req) {
  return req.access ? { subject: req.access.caller.subject, roles: req.access.caller.roles } : undefined;
}

/**
 * The listeners that may receive an event about the resource, each with the resource as that
 * listener may see it. The roles are looked up for the event, with the component's own token, so a
 * changed permission applies within seconds.
 * @returns {Array} of { client, doc }
 */
async function recipients(db, clients, type, doc) {
  if (!enforcing) return clients.map(client => ({ client, doc }));
  const result = [];
  // The metrics listener belongs to this component. It is configured, so that it needs no token.
  if (process.env.INTERNAL_LISTENER_URL) {
    result.push({ client: { callback: process.env.INTERNAL_LISTENER_URL, _query: '{"criteria":{},"options":{}}' }, doc });
  }
  const limitedType = scope.RESOURCES.includes(type);
  const claims = limitedType ? await scope.claimsOn(db, type, doc) : [];
  const listeners = clients.filter(c => c._access);
  for (const client of listeners) {
    try {
      const grants = await grantsFor(client._access.roles, await componentClient.authorization());
      const organizations = grants.organizations(type, 'Read');
      if (!organizations) continue;
      if (organizations === ALL_ORGANIZATIONS) {
        result.push({ client, doc });
      } else if (scope.belongsTo(claims, organizations)) {
        const visible = await scope.resourcesOf(db, organizations);
        result.push({ client, doc: (await scope.withoutHiddenReferences(db, type, [doc], visible))[0] });
      }
    } catch (error) {
      console.log('authorization: no event sent to listener ' + client.id + ': ' + error.message);
    }
  }
  return result;
}

module.exports = { middleware, entrypoint, isLimited, visibleTo, limitCriteria, redact, checkStored, checkPayload, subscriberOf, recipients };
