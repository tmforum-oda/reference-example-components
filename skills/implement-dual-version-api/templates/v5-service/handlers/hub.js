'use strict';

// POST /hub and DELETE /hub/{id} (spec §3, rule 12). v5 listeners are kept in the HUB
// collection that the v4 service uses too, marked _apiVersion 'v5' and _serviceGroup
// '<apiName>/v5', so each service's changes reach the listeners of both versions.
//
// Registering is idempotent: the same callback and query again returns the listener
// already registered (an initialization job that re-runs does not get every event twice).

const compat = require('../utils/compat');
const { PREFIX } = require('../utils/config');
const { sendError } = require('../utils/tmfError');

function response(doc) {
  const out = { '@type': 'Hub', id: doc.id, callback: doc.callback };
  if (doc.query !== undefined) out.query = doc.query;
  return out;
}

function createHubHandlers(options) {
  const store = options.store;
  const HUB = compat.HUB;

  async function createHub(req, res) {
    const body = { callback: req.body.callback };
    if (req.body.query !== undefined) body.query = req.body.query;
    try {
      const existing = await store.findOne(HUB, compat.sameListener('v5', body));
      if (existing) return res.status(201).json(response(existing));
      const doc = compat.listenerDoc('v5', body);
      await store.insert(HUB, doc);
      res.status(201).location(`${req.baseUrl}/hub/${doc.id}`).json(response(doc));
    } catch (err) {
      console.error(`createHub: ${err.stack || err.message}`);
      sendError(res, 503, `${PREFIX}-503`, 'Database unavailable', `createHub failed: ${err.message}`);
    }
  }

  async function hubDelete(req, res) {
    let n;
    try { n = await store.remove(HUB, { id: req.params.id, _serviceGroup: compat.serviceGroup('v5') }); } catch (err) {
      console.error(`hubDelete: ${err.stack || err.message}`);
      return sendError(res, 503, `${PREFIX}-503`, 'Database unavailable', `hubDelete failed: ${err.message}`);
    }
    if (!n) return sendError(res, 404, `${PREFIX}-404`, 'Listener not found', `No v5 listener with id ${req.params.id}`);
    res.status(204).end();
  }

  return { createHub, hubDelete };
}

module.exports = { createHubHandlers };
