'use strict';

// The errors of the access checks (authorization.js and the files that it uses, which are the same
// in every API), answered as TMF620 v5 Error bodies.

const tmfError = require('./tmfError');

const STATUS = {
  INTERNAL_SERVER_ERROR: [500, 'Internal server error'],
  SERVICE_UNAVAILABLE: [503, 'Service unavailable'],
  INVALID_BODY: [400, 'Invalid body'],
  INVALID_BODY_FIELD: [400, 'Invalid body field'],
  INVALID_QUERY_STRING_PARAMETER_VALUE: [400, 'Invalid query'],
  MISSING_CREDENTIALS: [401, 'Missing credentials'],
  INVALID_CREDENTIALS: [401, 'Invalid credentials'],
  EXPIRED_CREDENTIALS: [401, 'Expired credentials'],
  ACCESS_DENIED: [403, 'Access denied'],
  RESOURCE_NOT_FOUND: [404, 'Resource not found']
};
const TErrorEnum = Object.fromEntries(Object.keys(STATUS).map(name => [name, name]));

class TError extends Error {
  constructor(code, message) {
    super(message);
    if (!STATUS[code]) throw new Error('Unknown error code ' + code);
    this.code = code;
  }

  statusCode() { return STATUS[this.code][0]; }

  reason() { return STATUS[this.code][1]; }
}

function sendError(res, error) {
  tmfError.sendError(res, error.statusCode(), `TMF620-V5-${error.statusCode()}`, error.reason(), error.message);
}

module.exports = { TError, TErrorEnum, sendError };
