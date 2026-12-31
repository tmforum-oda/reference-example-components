'use strict';

// Events to /hub listeners of both API versions (spec §3, rule 12), with no other
// dependency: lib/events.js binds it to compat.config.json, and a v5-only service
// (no compat package) gets a copy of this file as utils/hub.js.
//
// Both services keep their listeners in one HUB collection. A listener's version is
// its _apiVersion ('v4' when missing, as for listeners the v4 service registered
// before dual-running) and its _serviceGroup is '<apiName>/<version>'. A listener the v4
// service registered has the group its generated notificationUtils gives: the two path
// segments after the first one, so 'tmf-api/<apiName>' behind the Canvas's
// /<release>-<component> prefix and '<apiName>/v4' without one (docker-compose). Every
// change is published once to every listener, in that listener's version:
//
//   const hub = makeHub({ apiName, resources, v5Events, v4Events, toV4, v5Hrefs });
//   const events = hub.createPublisher({ connect, post, log });
//   events.publish({ resource, change: 'create' | 'update' | 'delete', doc, old, versions: ['v5'], ctx })
//
// doc and old are stored (v5) documents. `versions` are the listener versions to deliver
// to: the v4 service passes ['v5'] (its own notificationUtils still notifies v4
// listeners, as it always did); the v5 service passes ['v4', 'v5'] (['v5'] when v5-only).
//
// v5 events are named from the v5 OAS (v5Events, for example ProductCatalogCreateEvent);
// a change the v5 OAS has no event for is not published to v5 listeners. v4 events use
// the names of the v4 service's generated notificationUtils (<V4Def>CreationNotification,
// ...AttributeValueChangeNotification, ...StateChangeNotification, ...RemoveNotification),
// so a v4 listener gets the same event whichever service made the change. A v4 service that
// names its events from its own specification (create-oda-component's notificationUtils since
// it has getEventType) gives those names in v4Events, for example CatalogCreateEvent. They
// are then used in the same way as there, and a change without a v4 event is not published.
//
//   resources: { <key>: { v5Def, v4Def?, subtypeOf?, v5Type? } }: a subtype (TMF639
//     physicalResource) sends v5 listeners its base's v5 event (ResourceCreateEvent)
//   keyFor(key, storedV5) -> key       the subtype a stored document's @type names (optional)
//   toV4(key, storedV5, ctx) -> { doc }      (omitted when v5-only: no v4 events)
//   v5Hrefs(doc, ctx)                       sets the v5 hrefs in a stored document copy

const crypto = require('crypto');

const HUB = 'HUB';
const V5_SUFFIX = { create: 'CreateEvent', attributeValueChange: 'AttributeValueChangeEvent', stateChange: 'StateChangeEvent', delete: 'DeleteEvent' };
const V4_SUFFIX = { create: 'CreationNotification', attributeValueChange: 'AttributeValueChangeNotification', stateChange: 'StateChangeNotification', delete: 'RemoveNotification' };

function lowerFirst(s) { return s.charAt(0).toLowerCase() + s.slice(1); }

function versionOf(listener) {
  if (listener._apiVersion) return listener._apiVersion;
  const m = /\/(v\d+)$/.exec(listener._serviceGroup || '');
  return m ? m[1] : 'v4';
}

// A state change when the status attributes differ, as the v4 generator decides
function changeKind(change, doc, old) {
  if (change !== 'update') return change;
  if (old && ['state', 'status', 'lifecycleStatus'].some(k => JSON.stringify(doc[k]) !== JSON.stringify(old[k]))) return 'stateChange';
  return 'attributeValueChange';
}

// The v4 event name for a change, chosen from the v4 specification as getEventType does
// in the v4 service's notificationUtils
function v4EventFromSpec(names, v4Def, kind, doc, old) {
  const changed = k => old && JSON.stringify(doc[k]) !== JSON.stringify(old[k]);
  const suffixes = kind === 'create' ? ['Create'] : kind === 'delete' ? ['Delete']
    : (changed('state') || changed('status') ? ['StateChange'] : []).concat('AttributeValueChange', 'Change');
  return suffixes.map(s => `${v4Def}${s}Event`).find(n => names.has(n));
}

function clean(doc) {
  const out = JSON.parse(JSON.stringify(doc));
  Object.keys(out).forEach(k => { if (k.charAt(0) === '_') delete out[k]; });
  return out;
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

function makeHub(options) {
  const apiName = options.apiName;
  const resources = options.resources;
  const v5Events = new Set(options.v5Events || []);
  const v4Events = new Set(options.v4Events || []);
  const toV4 = options.toV4;
  const keyFor = options.keyFor || (k => k);
  const v5Hrefs = options.v5Hrefs;

  function serviceGroup(version) { return `${apiName}/${version}`; }
  // the groups a listener of `version` may have (see the top of this file)
  function serviceGroups(version) {
    return version === 'v4' ? [serviceGroup('v4'), `tmf-api/${apiName}`] : [serviceGroup(version)];
  }

  // The event a listener of `version` gets, or undefined when that version has none
  function eventFor(version, resource, kind, storedV5, ctx, now, old) {
    const info = resources[resource];
    const time = (now || (() => new Date().toISOString()))();
    const eventId = crypto.randomUUID();
    if (version === 'v5') {
      const v5Def = info.subtypeOf && resources[info.subtypeOf] ? resources[info.subtypeOf].v5Def : info.v5Def;
      const eventType = v5Def + V5_SUFFIX[kind];
      if (v5Events.size && !v5Events.has(eventType)) return undefined;
      const doc = clean(storedV5);
      if (v5Hrefs && ctx && ctx.v5BaseUrl) v5Hrefs(doc, ctx);
      return { '@type': eventType, eventId, eventTime: time, eventType, event: { [lowerFirst(v5Def)]: doc } };
    }
    const key4 = keyFor(resource, storedV5);
    const info4 = resources[key4] || info;
    if (!toV4 || !info4.v4Def) return undefined;
    const view = toV4(key4, storedV5, ctx || {}).doc;
    const eventType = v4Events.size ? v4EventFromSpec(v4Events, info4.v4Def, kind, storedV5, old) : info4.v4Def + V4_SUFFIX[kind];
    if (!eventType) return undefined;
    return { eventId, eventTime: time, eventType, event: { [lowerFirst(info4.v4Def)]: clean(view) } };
  }

  function createPublisher(opts) {
    opts = opts || {};
    const connect = opts.connect;
    const post = opts.post || fetchPost;
    const log = opts.log || (m => console.log(m));

    // Resolves to the number of listeners notified; never rejects
    async function publish({ resource, change, doc, old, versions, ctx }) {
      try {
        const want = versions || (toV4 ? ['v4', 'v5'] : ['v5']);
        const db = await connect();
        const listeners = await db.collection(HUB).find({ _serviceGroup: { $in: [].concat(...want.map(serviceGroups)) } }).toArray();
        const kind = changeKind(change, doc, old);
        const byVersion = {};
        let sent = 0;
        await Promise.all(listeners.map(async l => {
          const v = versionOf(l);
          if (want.indexOf(v) < 0) return;
          if (!(v in byVersion)) byVersion[v] = eventFor(v, resource, kind, doc, ctx, opts.now, old);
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
    return Object.assign({}, body, { id: id || crypto.randomUUID(), _serviceGroup: serviceGroup(version), _apiVersion: version });
  }

  // The criteria that find a listener already registered with the same callback and query
  function sameListener(version, body) {
    return { callback: body.callback, query: body.query === undefined ? { $exists: false } : body.query, _serviceGroup: serviceGroup(version) };
  }

  return { createPublisher, eventFor, listenerDoc, sameListener, serviceGroup, versionOf, wants, changeKind, HUB };
}

module.exports = { makeHub, HUB, versionOf, wants, changeKind };
