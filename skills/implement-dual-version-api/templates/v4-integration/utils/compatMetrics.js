'use strict';

// Compatibility metric reporter (implement-dual-version-api).
//
// Counts are summed per (code, resource, operation) and sent in one batch to the
// metrics microservice (POST METRICS_COMPATIBILITY_URL, an array of
// {code, resource, operation, count}). Fire and forget: a request never waits for
// the metrics service, and if it is down the counts are dropped with one log line
// per outage.

const axios = require('axios');
const compat = require('@@COMPAT_PACKAGE@@');

// The shared reporter (the compat package), posting with axios: this service runs on Node 16
function createReporter(options) {
  return compat.createReporter(Object.assign({ post: (u, body) => axios.post(u, body, { timeout: 2000 }) }, options));
}

let defaultReporter;
function reporter() {
  if (!defaultReporter) defaultReporter = createReporter({ url: process.env.METRICS_COMPATIBILITY_URL });
  return defaultReporter;
}

module.exports = { createReporter, reporter };
