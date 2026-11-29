#!/usr/bin/env node
'use strict';

// Writes the upgrade seed through the v4 API of the release installed from the
// previous chart (verify-dual-version-upgrade, spec 4.5 step 3).
//
//   node seed.js --suite source/<C>/tests/bdd --seed seed.json --out seeded.json
//                [--no-test-data] [--listener <callback URL>]
//
// - every entry of the suite's test data, dependencies first (expect "converted");
// - every document of seed.json from make_seed.py (expect "quarantined" or
//   "unconvertible");
// - with --listener, a hub registration (the previous chart's init Job usually
//   registers the metrics listener already; verify.py counts the listeners).
//
// The base URL is the suite's: <ENV>_V4_BASE_URL, or the Canvas gateway for release r1
// (see the suite's support/config.js). Names end in " (seed)", so the suite's cleanup,
// which only deletes what carries its run id, never removes them.

const path = require('path');
const fs = require('fs');

function args(argv) {
  const a = { testData: true };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--suite') a.suite = argv[++i];
    else if (k === '--seed') a.seed = argv[++i];
    else if (k === '--out') a.out = argv[++i];
    else if (k === '--listener') a.listener = argv[++i];
    else if (k === '--no-test-data') a.testData = false;
    else throw new Error(`unknown argument ${k}`);
  }
  if (!a.suite || !a.out) throw new Error('usage: seed.js --suite <bdd folder> [--seed seed.json] --out seeded.json');
  return a;
}

async function main() {
  const a = args(process.argv);
  const suite = path.resolve(a.suite);
  const { SUITE, nameAttr, loadConfig, resourceUrl } = require(path.join(suite, 'support', 'config'));
  const config = loadConfig(process.env);
  if (config.tlsInsecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (config.accessToken) headers.Authorization = `Bearer ${config.accessToken}`;
  const out = { api: SUITE.api, baseUrl: config.baseUrls.v4, startedAt: new Date().toISOString(), documents: [], listeners: [], failures: [] };
  const named = name => `${name} (seed)`;

  async function create(resource, body, record) {
    body = Object.assign({}, (SUITE.resources[resource].v4 || {}).defaults || {}, body);
    const res = await fetch(resourceUrl(config, 'v4', resource), { method: 'POST', headers, body: JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { json = undefined; }
    if (res.status !== 201 || !json || !json.id) {
      out.failures.push(Object.assign({ resource, status: res.status, response: text.slice(0, 500) }, record));
      return undefined;
    }
    const doc = Object.assign({ resource, id: json.id, name: json[nameAttr(resource)] }, record);
    out.documents.push(doc);
    return doc;
  }

  if (a.testData) {
    const testData = require(path.join(suite, 'testData'));
    const made = {};
    const ctx = { ref: (kind, key) => made[`${kind}/${key}`], name: named };
    for (const [kind, key] of testData.everything()) {
      const doc = await create(kind, testData.payload('v4', kind, key, ctx), { key, expect: 'converted' });
      if (doc) made[`${kind}/${key}`] = doc;
    }
  }
  if (a.seed) {
    const seed = JSON.parse(fs.readFileSync(a.seed, 'utf8'));
    for (const d of seed.documents) {
      const body = Object.assign({ [nameAttr(d.resource)]: named(`${d.row} ${d.expect}`) }, d.body);
      const record = { row: d.row, expect: d.expect };
      if (d.quarantined) record.quarantined = d.quarantined;
      if (d.dropped) record.dropped = d.dropped;
      if (d.code) record.code = d.code;
      if (d.path) record.path = d.path;
      await create(d.resource, body, record);
    }
  }
  if (a.listener) {
    const res = await fetch(`${config.baseUrls.v4}/hub`, { method: 'POST', headers, body: JSON.stringify({ callback: a.listener }) });
    const text = await res.text();
    if (res.status === 201) out.listeners.push(JSON.parse(text));
    else out.failures.push({ hub: a.listener, status: res.status, response: text.slice(0, 500) });
  }
  fs.writeFileSync(a.out, JSON.stringify(out, null, 2) + '\n');
  const by = {};
  out.documents.forEach(d => { by[d.expect] = (by[d.expect] || 0) + 1; });
  console.log(`seeded ${out.documents.length} documents through ${config.baseUrls.v4}: ${JSON.stringify(by)}; ${out.listeners.length} listener(s); ${out.failures.length} failure(s)`);
  out.failures.forEach(f => console.log(`  failed: ${JSON.stringify(f)}`));
  process.exitCode = out.failures.length ? 1 : 0;
}

main().catch(e => { console.error(e); process.exitCode = 2; });
