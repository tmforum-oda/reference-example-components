'use strict';

// Events to /hub listeners of both API versions (spec §3, rule 12): lib/hub.js bound
// to compat.config.json (apiName, resources, "events.v5" and "events.v4") and the v4 translator.

const { config } = require('./config');
const { RESOURCES, keyFor } = require('./model');
const { toV4 } = require('./translate');
const { mapHrefs, buildHref } = require('./href');
const { makeHub } = require('./hub');

module.exports = makeHub({
  apiName: config.apiName,
  resources: RESOURCES,
  keyFor,
  v5Events: (config.events || {}).v5,
  v4Events: (config.events || {}).v4,
  toV4,
  v5Hrefs: (doc, ctx) => mapHrefs(doc, h => buildHref(h, 'v5', ctx.v5BaseUrl))
});
