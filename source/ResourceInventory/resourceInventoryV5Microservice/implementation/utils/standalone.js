'use strict';

// The v5-only stand-in for the compat package (spec §4.3): the same interface, with
// no v4 API to share storage with. Every stored document is already v5, hrefs to this
// component are stored as /<key>/<id> (as with dual running, so adding the v4 API
// later needs no data change), events go to v5 listeners only, and there is no
// migration and no compatibility metric.

const { config } = require('./config');
const { makeHub } = require('./hub');

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const RESOURCES = {};
const SEGMENT_TO_KEY = {};
for (const [v5Def, r] of Object.entries(config.resources)) {
  RESOURCES[r.key] = { v5Def, v5Segment: r.segment, collection: r.collection };
  SEGMENT_TO_KEY[r.segment] = r.key;
}
const VERSIONED = new RegExp(`${esc(config.basePath.replace(/\/+$/, ''))}/(${Object.keys(SEGMENT_TO_KEY).map(esc).join('|')})/([^/?#]+)/?$`);
const NEUTRAL = new RegExp(`^/(${Object.keys(RESOURCES).map(esc).join('|')})/([^/?#]+)$`);

function normaliseHref(href, componentName) {
  if (typeof href !== 'string' || NEUTRAL.test(href)) return href;
  const m = VERSIONED.exec(href);
  if (!m) return href;
  if (componentName && href.indexOf('/' + componentName + '/') < 0) return href;
  return `/${SEGMENT_TO_KEY[m[1]]}/${m[2]}`;
}

function buildHref(stored, version, baseUrl) {
  if (typeof stored !== 'string') return stored;
  const m = NEUTRAL.exec(stored);
  if (!m) return stored;
  return `${baseUrl.replace(/\/+$/, '')}/${RESOURCES[m[1]].v5Segment}/${m[2]}`;
}

function mapHrefs(doc, fn) {
  if (Array.isArray(doc)) { doc.forEach(d => mapHrefs(d, fn)); return doc; }
  if (!doc || typeof doc !== 'object') return doc;
  for (const k of Object.keys(doc)) {
    if (k === 'href' && typeof doc[k] === 'string') doc[k] = fn(doc[k]);
    else if (doc[k] && typeof doc[k] === 'object') mapHrefs(doc[k], fn);
  }
  return doc;
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = v => JSON.parse(JSON.stringify(v));

// RFC 7386
function mergePatch(target, patch) {
  if (!isObject(patch)) return clone(patch);
  const result = isObject(target) ? clone(target) : {};
  for (const k of Object.keys(patch)) {
    if (patch[k] === null) delete result[k];
    else result[k] = mergePatch(result[k], patch[k]);
  }
  return result;
}

const hub = makeHub({
  apiName: config.apiName,
  resources: RESOURCES,
  v5Events: config.events,
  v5Hrefs: (doc, ctx) => mapHrefs(doc, h => buildHref(h, 'v5', ctx.v5BaseUrl))
});

module.exports = {
  API: config.api,
  CONFIG: config,
  RESOURCES,
  STORAGE_SCHEMA: config.storageSchema,
  DEFAULT_LIFECYCLE_STATUS: config.defaultLifecycleStatus || undefined,
  CODES: {},
  isMigrated: () => true,
  migrateStored: undefined,
  normaliseHref,
  buildHref,
  mapHrefs,
  mergePatch,
  checkV5Value: () => undefined,
  createReporter: () => ({ record() {}, recordAll() {} }),
  createPublisher: hub.createPublisher,
  eventFor: hub.eventFor,
  listenerDoc: hub.listenerDoc,
  sameListener: hub.sameListener,
  serviceGroup: hub.serviceGroup,
  HUB: hub.HUB
};
