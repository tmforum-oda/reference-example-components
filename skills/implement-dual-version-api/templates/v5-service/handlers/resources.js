'use strict';

// create / list / retrieve / patch / delete for every resource in service.config.json,
// on the collections shared with the v4 API when dual running
// (implement-dual-version-api; first built for TMF620 in #87).
//
// The stored document is the v5 resource itself, so no translation is needed:
//   - internal fields start with '_' (_id, _schema) and are never returned
//   - hrefs to this component's resources are stored version-neutral (/<key>/<id>) and
//     built from the v5 base path in every response
//   - with dual running, documents without the _schema marker were written by an older
//     v4 service (spec §8). The v4 API migrates them when it starts; one written after
//     that (for example by the previous v4 pod during a rolling upgrade) is migrated
//     here, with the same code, the first time a GET, PATCH or list meets it. Only a
//     document that cannot be converted is refused (500) on a GET or PATCH and left
//     out of lists, so it is never served as v5
//   - every change is published to the /hub listeners of both versions (rule 12)

const crypto = require('crypto');
const compat = require('../utils/compat');
const { config, PREFIX, basePathFor } = require('../utils/config');
const { sendError } = require('../utils/tmfError');
const { buildQuery, projectDoc } = require('../utils/query');
const { applyJsonPatch } = require('../utils/jsonPatch');

const API = config.api;
const DEFAULT_LIFECYCLE_STATUS = config.defaultLifecycleStatus || compat.DEFAULT_LIFECYCLE_STATUS;
const CV_TYPE = config.characteristicValueBase ? new RegExp(config.characteristicValueBase + '$') : null;

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

// The OAS validator does not check `value` against the @type of a characteristic value
// subtype (common pattern CV), so every one in the document is checked here.
function charValueProblems(node, path, out) {
  out = out || [];
  if (!CV_TYPE) return out;
  if (Array.isArray(node)) { node.forEach((n, i) => charValueProblems(n, `${path}[${i}]`, out)); return out; }
  if (!isObject(node)) return out;
  if (typeof node['@type'] === 'string' && CV_TYPE.test(node['@type'])) {
    const err = compat.checkV5Value(node);
    if (err) out.push(`${path}: ${err}`);
  }
  Object.keys(node).forEach(k => charValueProblems(node[k], path ? `${path}.${k}` : k, out));
  return out;
}

// The matrix row of a code, for referenceError
function rowLink(suffix) {
  const c = compat.CODES && compat.CODES[`${API}-COMPAT-${suffix}`];
  const url = (compat.CONFIG && compat.CONFIG.matrixUrl) || config.matrixUrl;
  return c && c.row && url ? { referenceError: `${url}#${c.row}` } : undefined;
}

function createHandlers(options) {
  const store = options.store;
  const componentName = options.componentName;
  const basePath = basePathFor(componentName);
  const reporter = options.reporter || { record() {}, recordAll() {} };
  const log = options.log || (m => console.log(m));
  const events = options.events || { publish: async () => 0 };
  const versions = compat.DUAL ? ['v4', 'v5'] : ['v5'];
  const ctx = { componentName, v5BaseUrl: basePath, v4BaseUrl: compat.DUAL ? `/${componentName}${compat.CONFIG.basePaths.v4.replace(/\/+$/, '')}` : undefined };
  const publish = (key, change, doc, old) => { events.publish({ resource: key, change, doc, old, versions, ctx }); };
  // Documents that could not be converted, by content: logged and counted once, and
  // tried again only when their content changes (for example after a fix through v4)
  const unconvertible = new Map();

  // A stored document in the v4 format -> {doc} (now stored in the v5 format) or {problems}
  async function migrateOne(info, stored) {
    if (stored.id === undefined || stored.id === null) {
      return { problems: [{ path: 'id', detail: 'the stored document has no id' }] };
    }
    const key = `${info.collection}/${stored._id}`;
    const fingerprint = crypto.createHash('sha1').update(JSON.stringify(stored)).digest('hex');
    const known = unconvertible.get(key);
    if (known && known.fingerprint === fingerprint) return { problems: known.problems };

    const r = compat.migrateStored(info.key, stored, { componentName });
    if (!r.doc) {
      unconvertible.set(key, { fingerprint, problems: r.problems });
      log(`${API} migration (v5 API): ${info.key}/${stored.id} cannot be converted and is left unchanged: ${compat.describeProblems(r.problems)}`);
      reporter.recordAll(r.problems, info.key, 'migration');
      return { problems: r.problems };
    }
    if (r.quarantine) await store.upsert(compat.QUARANTINE, { resourceType: info.collection, id: stored.id }, r.quarantine);
    const matched = await store.replace(info.collection, Object.assign({ _id: stored._id }, compat.NOT_MIGRATED), r.doc);
    if (!matched) {
      // converted meanwhile by the v4 API or another replica
      const now = await store.findOne(info.collection, { _id: stored._id });
      if (compat.isMigrated(now)) return { doc: now };
      return { problems: [{ path: 'id', detail: 'the stored document changed while it was being converted; try again' }] };
    }
    unconvertible.delete(key);
    const notes = [];
    if (r.quarantined.length) notes.push(`moved ${r.quarantined.map(q => q.path).join(', ')} to ${compat.QUARANTINE} (${API} v5 has no equivalent)`);
    if (r.defaulted) notes.push(`lifecycleStatus set to "${DEFAULT_LIFECYCLE_STATUS}" (it had none)`);
    log(`${API} migration (v5 API): ${info.key}/${stored.id} converted to the v5 storage format${notes.length ? ': ' + notes.join('; ') : ''}`);
    if (r.quarantined.length) reporter.record('W-V4ONLY-QUARANTINED', info.key, 'migration', r.quarantined.length);
    return { doc: Object.assign({ _id: stored._id }, r.doc) };
  }

  // Converts every document of the collection still in the v4 format (normally none);
  // returns how many could not be converted
  async function migratePending(info) {
    if (!compat.migrateStored) return 0;
    const pending = await store.find(info.collection, compat.NOT_MIGRATED, {});
    let left = 0;
    for (const stored of pending) { if ((await migrateOne(info, stored)).problems) left++; }
    return left;
  }

  // The stored document, converted first when it is still in the v4 format
  async function current(res, info, id, what) {
    let doc;
    try { doc = await store.findOne(info.collection, { id }); } catch (err) { failed(res, err, what); return undefined; }
    if (!doc) { sendError(res, 404, `${PREFIX}-404`, 'Resource not found', `No ${info.key} with id ${id}`); return undefined; }
    if (!compat.isMigrated(doc)) {
      let m;
      try { m = await migrateOne(info, doc); } catch (err) { failed(res, err, what); return undefined; }
      if (m.problems) { unmigrated(res, info, doc.id, m.problems); return undefined; }
      doc = m.doc;
    }
    return doc;
  }

  function toResponse(stored, fields, exclude) {
    const doc = JSON.parse(JSON.stringify(stored));
    Object.keys(doc).forEach(k => { if (k.charAt(0) === '_') delete doc[k]; });
    compat.mapHrefs(doc, h => compat.buildHref(h, 'v5', basePath));
    return projectDoc(doc, fields, exclude);
  }

  function unmigrated(res, info, id, problems) {
    sendError(res, 500, `${PREFIX}-500-UNMIGRATED`, `Stored data cannot be converted to the ${API} v5 format`,
      `${info.key} ${id} was written by an older v4 service and cannot be converted to the v5 storage format: ` +
      `${compat.describeProblems(problems)}. The v4 API still serves it: correct it through the v4 API (it is converted the next time it is read here), or delete it.`);
  }

  function failed(res, err, what) {
    console.error(`${what}: ${err.stack || err.message}`);
    sendError(res, 503, `${PREFIX}-503`, 'Database unavailable', `${what} failed: ${err.message}`);
  }

  function prepare(info, doc) {
    if (info.baseType && doc['@baseType'] === undefined) doc['@baseType'] = info.baseType;
    if (DEFAULT_LIFECYCLE_STATUS && info.lifecycleStatus !== false && doc.lifecycleStatus === undefined) doc.lifecycleStatus = DEFAULT_LIFECYCLE_STATUS;
    if (info.lastUpdate !== false) doc.lastUpdate = new Date().toISOString();
    compat.mapHrefs(doc, h => compat.normaliseHref(h, componentName));
    doc.href = `/${info.key}/${doc.id}`;
    doc._schema = compat.STORAGE_SCHEMA;
    return doc;
  }

  function refuseValues(res, problems) {
    // 400: the v5 OASes define no 422 response
    sendError(res, 400, `${PREFIX}-400-CHARVALUE-TYPE`, 'Characteristic value does not fit its @type',
      `${problems.length} characteristic value${problems.length > 1 ? 's do' : ' does'} not fit the declared @type: ${problems.join('; ')}`,
      rowLink('422-CHARVALUE-TYPE') || rowLink('400-CHARVALUE-TYPE'));
  }

  const handlers = {};
  const ops = options.operations || new Set();
  const has = id => !options.operations || ops.has(id);

  for (const resourceName of Object.keys(config.resources)) {
    const info = Object.assign({}, config.resources[resourceName]);

    if (has('create' + resourceName)) handlers['create' + resourceName] = async (req, res) => {
      const doc = JSON.parse(JSON.stringify(req.body));
      const problems = charValueProblems(doc, '');
      if (problems.length) return refuseValues(res, problems);
      if (doc.id === undefined) doc.id = crypto.randomUUID();
      try {
        if (await store.findOne(info.collection, { id: doc.id })) {
          return sendError(res, 409, `${PREFIX}-409`, 'Resource already exists', `${info.key} ${doc.id} already exists`);
        }
        prepare(info, doc);
        await store.insert(info.collection, doc);
      } catch (err) { return failed(res, err, 'create ' + info.key); }
      const body = toResponse(doc);
      res.status(201).location(body.href).json(body);
      publish(info.key, 'create', doc);
    };

    if (has('retrieve' + resourceName)) handlers['retrieve' + resourceName] = async (req, res) => {
      const q = buildQuery(req.originalUrl.split('?')[1]);
      const doc = await current(res, info, req.params.id, 'retrieve ' + info.key);
      if (doc) res.json(toResponse(doc, q.options.fields, q.options.exclude));
    };

    if (has('list' + resourceName)) handlers['list' + resourceName] = async (req, res) => {
      const q = buildQuery(req.originalUrl.split('?')[1]);
      if (q.problems.length) return sendError(res, 400, `${PREFIX}-400`, 'Invalid query', q.problems.join('; '));
      // Documents still in the v4 format are converted first. One that cannot be
      // converted is left out (a GET of it answers 500), so it does not break the list
      const criteria = compat.DUAL ? Object.assign({}, q.criteria, { _schema: compat.STORAGE_SCHEMA }) : q.criteria;
      let docs, total;
      try {
        const left = await migratePending(info);
        total = await store.count(info.collection, criteria);
        docs = await store.find(info.collection, criteria, { skip: q.options.skip, limit: q.options.limit, sort: q.options.sort, projection: q.options.projection });
        if (left) console.warn(`list ${info.key}: ${left} document(s) left out: they cannot be converted to the v5 storage format (see the migration log)`);
      } catch (err) { return failed(res, err, 'list ' + info.key); }
      res.set('X-Total-Count', String(total));
      res.set('X-Result-Count', String(docs.length));
      res.status(200).json(docs.map(d => toResponse(d, q.options.fields, q.options.exclude)));
    };

    if (has('patch' + resourceName)) handlers['patch' + resourceName] = async (req, res) => {
      const type = (req.headers['content-type'] || 'application/json').split(';')[0].trim();
      if (type === 'application/json-patch-query+json') {
        return sendError(res, 501, `${PREFIX}-501`, 'JSON Patch Query not implemented',
          'This reference implementation supports application/merge-patch+json, application/json and application/json-patch+json');
      }
      const stored = await current(res, info, req.params.id, 'patch ' + info.key);
      if (!stored) return undefined;

      const doc = JSON.parse(JSON.stringify(stored));
      const internal = {};
      Object.keys(doc).forEach(k => { if (k.charAt(0) === '_') { internal[k] = doc[k]; delete doc[k]; } });

      let patched;
      if (type === 'application/json-patch+json') {
        const r = applyJsonPatch(doc, req.body);
        if (r.error) return sendError(res, r.status, `${PREFIX}-${r.status}`, r.status === 409 ? 'Patch test failed' : 'Patch cannot be applied', r.error);
        patched = r.doc;
      } else {
        patched = compat.mergePatch(doc, req.body);
      }
      if (!isObject(patched)) return sendError(res, 400, `${PREFIX}-400`, 'Patch cannot be applied', 'the result is not an object');
      if (patched.id !== stored.id) return sendError(res, 400, `${PREFIX}-400`, 'id cannot be changed', `id is ${stored.id}`);
      const problems = charValueProblems(patched, '');
      if (problems.length) return refuseValues(res, problems);

      prepare(info, patched);
      if (internal._serviceType !== undefined) patched._serviceType = internal._serviceType;
      try { await store.replace(info.collection, { id: stored.id }, patched); } catch (err) { return failed(res, err, 'patch ' + info.key); }
      res.status(200).json(toResponse(patched));
      publish(info.key, 'update', patched, stored);
    };

    if (has('delete' + resourceName)) handlers['delete' + resourceName] = async (req, res) => {
      let doc;
      try {
        doc = await store.findOne(info.collection, { id: req.params.id });
        if (doc && !(await store.remove(info.collection, { id: req.params.id }))) doc = null;
      } catch (err) { return failed(res, err, 'delete ' + info.key); }
      if (!doc) return sendError(res, 404, `${PREFIX}-404`, 'Resource not found', `No ${info.key} with id ${req.params.id}`);
      res.status(204).end();
      if (compat.isMigrated(doc)) publish(info.key, 'delete', doc);
    };
  }

  return handlers;
}

module.exports = { createHandlers, charValueProblems };
