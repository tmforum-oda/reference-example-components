'use strict';

// Maps each v5 operationId to a handler (req, res, next).
//
// Implemented: create / list / retrieve / patch / delete of the resources in
// service.config.json (handlers/resources.js), and createHub / hubDelete
// (handlers/hub.js). The other operations (the listener endpoints, which a client
// implements, and any resource left out of service.config.json) answer 501.

const { config, PREFIX } = require('../utils/config');
const { sendError } = require('../utils/tmfError');

const VERBS = ['create', 'list', 'retrieve', 'patch', 'delete'];
const IN_SCOPE = new Set(Object.keys(config.resources).flatMap(r => VERBS.map(v => v + r)).concat(['createHub', 'hubDelete']));
const SCOPE = Object.values(config.resources).map(r => r.segment).concat(['hub']).join(', ');

function notImplemented(operationId, why) {
  return function (req, res) {
    sendError(res, 501, `${PREFIX}-501`, 'Operation not implemented',
      `${operationId} (${req.method} ${req.path}) ${why}`);
  };
}

// implemented: handlers keyed by operationId
function handlerLookup(implemented) {
  return function handlerFor(operationId) {
    if (implemented && implemented[operationId]) return implemented[operationId];
    if (IN_SCOPE.has(operationId)) return notImplemented(operationId, 'is not available: this API was started without a database.');
    return notImplemented(operationId, `is not part of this reference implementation, which covers ${SCOPE}.`);
  };
}

module.exports = { handlerLookup, IN_SCOPE, VERBS };
