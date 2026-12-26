'use strict';

// Events to the v5 /hub listeners for changes made through the v4 API (spec §3, rule 12).
// The v4 listeners are notified by notificationUtils, as before; both versions keep
// their listeners in the one HUB collection, told apart by _serviceGroup.

const axios = require('axios');
const compat = require('@@COMPAT_PACKAGE@@');
const mongoUtils = require('./mongoUtils');
const storage = require('./compatStorage');

let publisher;
function get() {
  if (!publisher) {
    publisher = compat.createPublisher({
      connect: mongoUtils.connect,
      post: (url, body) => axios.post(url, body, { timeout: 5000 })   // this service runs on Node 16
    });
  }
  return publisher;
}

// Fire and forget: never delays or fails the request
function publish({ resource, change, doc, old }) {
  if (process.env.PUBLISH_V5_EVENTS === 'false') return Promise.resolve(0);
  const ctx = { componentName: storage.componentName(), v5BaseUrl: storage.v5BasePath() };
  return get().publish({ resource, change, doc, old, versions: ['v5'], ctx });
}

module.exports = { publish };
