'use strict';

// Events to /hub listeners of both API versions (spec §3, rule 12).
//
// Both services keep their listeners in one HUB collection. A listener's version is
// its _apiVersion ('v4' when missing, as for listeners the v4 service registered
// before dual-running) and its _serviceGroup is '<apiName>/<version>'. Every change is
// published once to every listener, in that listener's version:
//
//   const events = createPublisher({ connect, post });
//   events.publish({ resource, change: 'create' | 'update' | 'delete', doc, old, versions: ['v5'], ctx })
//
// doc and old are stored (v5) documents. `versions` are the listener versions to deliver
// to: the v4 service passes ['v5'] (its own notificationUtils still notifies v4
// listeners, as it always did); the v5 service passes ['v4', 'v5'].
//
// v5 events are named from the v5 OAS (compat.config.json "events.v5"), for example
// ProductCatalogCreateEvent; a change the v5 OAS has no event for is not published to v5
// listeners. v4 events use the names of the v4 service's generated notificationUtils
// (<V4Def>CreationNotification, ...AttributeValueChangeNotification,
// ...StateChangeNotification, ...RemoveNotification), so a v4 listener gets the same
// event whichever service made the change.

const crypto = require('crypto');
const { config } = require('./config');
const { RESOURCES } = require('./model');
const { toV4 } = require('./translate');

const HUB = 'HUB';
const V5_EVENTS = new Set(((config.events || {}).v5) || []);
const API_NAME = config.apiName;

function lowerFirst(s) { return s.charAt(0).toLowerCase() + s.slice(1); }

function versionOf(listener) {
  if (listener._apiVersion) return listener._apiVersion;
  const m = /\/(v\d+)$/.exec(listener._serviceGroup || '');
  return m ? m[1] : 'v4';
}

function serviceGroup(version) { return `${API_NAME}/${version}`; }

// A state change when the status attributes differ, as the v4 generator decides
function changeKind(change, doc, old) {
  if (change !== 'update') return change;
  if (old && ['state', 'status', 'lifecycleStatus'].some(k => JSON.stringify(doc[k]) !== JSON.stringify(old[k]))) return 'stateChange';
  return 'attributeValueChange';
}

const V5_SUFFIX = { create: 'CreateEvent', attributeValueChange: 'AttributeValueChangeEvent', stateChange: 'StateChangeEvent', delete: 'DeleteEvent' };
const V4_SUFFIX = { create: 'CreationNotification', attributeValueChange: 'AttributeValueChangeNotification', stateChange: 'StateChangeNotification', delete: 'RemoveNotification' };

function clean(doc) {
  const out = JSON.parse(JSON.stringify(doc));
  Object.keys(out).forEach(k => { if (k.charAt(0) === '_') delete out[k]; });
  return out;
}

// The event a listener of `version` gets, or undefined when that version has none
function eventFor(version, resource, kind, storedV5, ctx, now) {
  const info = RESOURCES[resource];
  const time = (now || (() => new Date().toISOString()))();
  const eventId = crypto.randomUUID();
  if (version === 'v5') {
    const eventType = info.v5Def + V5_SUFFIX[kind];
    if (V5_EVENTS.size && !V5_EVENTS.has(eventType)) return undefined;
    const doc = clean(storedV5);
    if (ctx && ctx.v5BaseUrl) {
      const { mapHrefs, buildHref } = require('./href');
      mapHrefs(doc, h => buildHref(h, 'v5', ctx.v5BaseUrl));
    }
    return { '@type': eventType, eventId, eventTime: time, eventType, event: { [lowerFirst(info.v5Def)]: doc } };
  }
  const view = toV4(resource, storedV5, ctx || {}).doc;
  const eventType = info.v4Def + V4_SUFFIX[kind];
  return { eventId, eventTime: time, eventType, event: { [lowerFirst(info.v4Def)]: clean(view) } };
}

// v5 listeners may register with query "eventType=A,B" (or eventType=A&eventType=B)
function wants(listener, eventType) {
  if (versionOf(listener) !== 'v5' || !listener.query) return true;
  const types = [];
  String(listener.query).split('&').forEach(part => {
    const [k, v] = part.split('=');
    if (k && k.trim() === 'eventType' && v) types.push(...decodeURIComponent(v).split(',').map(s => s.trim()));
  });
  return !types.length || types.indexOf(eventType) >= 0;
}

function fetchPost(url, body) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); });
}

function createPublisher(options) {
  options = options || {};
  const connect = options.connect;
  const post = options.post || fetchPost;
  const log = options.log || (m => console.log(m));

  // Resolves to the number of listeners notified; never rejects
  async function publish({ resource, change, doc, old, versions, ctx }) {
    try {
      const want = versions || ['v4', 'v5'];
      const db = await connect();
      const listeners = await db.collection(HUB).find({ _serviceGroup: { $in: want.map(serviceGroup) } }).toArray();
      const kind = changeKind(change, doc, old);
      const byVersion = {};
      let sent = 0;
      await Promise.all(listeners.map(async l => {
        const v = versionOf(l);
        if (want.indexOf(v) < 0) return;
        if (!(v in byVersion)) byVersion[v] = eventFor(v, resource, kind, doc, ctx, options.now);
        const event = byVersion[v];
        if (!event || !wants(l, event.eventType)) return;
        try {
          await post(l.callback, event);
          sent++;
        } catch (err) {
          log(`events: ${event.eventType} to ${l.callback} failed: ${err.message || err}`);
        }
      }));
      return sent;
    } catch (err) {
      log(`events: publish ${change} ${resource} failed: ${err.message || err}`);
      return 0;
    }
  }

  return { publish };
}

// The HUB document of a listener a service registers (both versions use one collection)
function listenerDoc(version, body, id) {
  const doc = Object.assign({}, body, { id: id || crypto.randomUUID(), _serviceGroup: serviceGroup(version), _apiVersion: version });
  return doc;
}

module.exports = { createPublisher, eventFor, listenerDoc, versionOf, serviceGroup, HUB, wants, changeKind };
