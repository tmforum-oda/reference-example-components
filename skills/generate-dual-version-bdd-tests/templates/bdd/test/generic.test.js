'use strict';

// The support layer against this suite's bdd.config.json (no API needed). The same
// file for every API: generate-dual-version-bdd-tests/templates/bdd/test.

const test = require('node:test');
const assert = require('node:assert');
const { SUITE, API, ENV, VERSIONS, RESOURCES, CLEANUP_ORDER, loadConfig, resourceUrl } = require('../support/config');
const { cleanupPlan } = require('../support/cleanup');
const { validateResource, SCHEMA_NAMES } = require('../clients/schemas');
const { @@Api@@Response } = require('../clients/@@Api@@Client');
const { missingContent, resolveText } = require('../support/telco');
const { parseCompatibilityCounter, total } = require('../support/metrics');

const CLIENTS = { v4: () => require('../clients/@@Api@@V4Client').@@Api@@V4Client, v5: () => require('../clients/@@Api@@V5Client').@@Api@@V5Client };
const deps = { config: loadConfig({}), http: {}, runId: 'bdd-test' };
const client = v => new (CLIENTS[v]())(deps);

test('bdd.config.json names every resource in each version, and the cleanup order covers them all', () => {
  for (const v of VERSIONS) {
    for (const r of RESOURCES) {
      assert.ok(SUITE.resources[r][v] && SUITE.resources[r][v].path, `${r}: no ${v} path`);
      assert.ok(SCHEMA_NAMES[v][r], `${r}: no ${v} schema`);
    }
  }
  assert.deepStrictEqual(CLEANUP_ORDER.slice().sort(), RESOURCES.slice().sort());
});

test('default base URLs point at the local Canvas gateway for release r1; explicit ones win', () => {
  const c = loadConfig({});
  for (const v of VERSIONS) assert.strictEqual(c.baseUrls[v], `https://localhost/r1-${SUITE.componentName}${SUITE.basePaths[v]}`);
  assert.strictEqual(c.tlsInsecure, true);
  const env = {};
  for (const v of VERSIONS) env[`${ENV}_${v.toUpperCase()}_BASE_URL`] = `https://staging.example.com/a/${v}/`;
  const e = loadConfig(env);
  assert.strictEqual(e.baseUrls[VERSIONS[0]], `https://staging.example.com/a/${VERSIONS[0]}`);
  assert.strictEqual(e.tlsInsecure, false);
});

test('resource URLs use each version\'s own path; unknown versions and resources fail clearly', () => {
  const c = loadConfig({});
  for (const v of VERSIONS) {
    for (const r of RESOURCES) assert.ok(resourceUrl(c, v, r, 'x1').endsWith(`/${SUITE.resources[r][v].path}/x1`));
  }
  assert.throws(() => resourceUrl(c, 'v3', RESOURCES[0]), new RegExp(`Unknown ${API} API version 'v3'`));
  assert.throws(() => resourceUrl(c, VERSIONS[0], 'noSuchThing'), new RegExp(`Unknown ${API} resource 'noSuchThing'`));
});

test('cleanup follows the configured order, newest first within a type', () => {
  const created = [];
  RESOURCES.forEach(r => { created.push({ resource: r, id: `${r}-1` }); created.push({ resource: r, id: `${r}-2` }); });
  assert.deepStrictEqual(cleanupPlan(created).map(r => r.id), CLEANUP_ORDER.flatMap(r => [`${r}-2`, `${r}-1`]));
});

if (VERSIONS.includes('v5')) {
  test('v5: the builder adds @type and every default the FVO requires, and the result is a valid FVO', () => {
    const v5 = client('v5');
    for (const r of RESOURCES) {
      const cfg = SUITE.resources[r].v5;
      const body = v5.build(r, { name: 'n' });
      assert.strictEqual(body['@type'], cfg.type || cfg.schema, r);
      for (const k of Object.keys(cfg.defaults || {})) assert.deepStrictEqual(body[k], cfg.defaults[k], `${r}.${k}`);
      if (cfg.lastUpdate) assert.ok(body.lastUpdate, `${r}.lastUpdate`);
      if (cfg.fvo) assert.deepStrictEqual(require('../clients/schemas').validate('v5', cfg.fvo, body), [], `${r} as ${cfg.fvo}`);
    }
    assert.strictEqual(v5.build(RESOURCES[0], { '@type': 'Given' })['@type'], 'Given', 'given values win');
  });

  test('v5: patches are merge patches with @type; JSON Patch is left alone; a list is checked item by item', () => {
    const v5 = client('v5');
    const r = RESOURCES[0];
    const type = SUITE.resources[r].v5.type || SUITE.resources[r].v5.schema;
    assert.strictEqual(v5.patchContentType(), 'application/merge-patch+json');
    assert.deepStrictEqual(v5.shapePatch(r, { description: 'd' }), { '@type': type, description: 'd' });
    assert.deepStrictEqual(v5.shapePatch(r, [{ op: 'remove', path: '/x' }]), [{ op: 'remove', path: '/x' }]);
    const errors = validateResource('v5', r, [{ '@type': type, id: 'a' }, { id: 'b' }]);
    assert.ok(errors.some(e => e.startsWith('[1]')), JSON.stringify(errors));
    assert.ok(!errors.some(e => e.startsWith('[0]')), JSON.stringify(errors));
  });
}

if (VERSIONS.includes('v4')) {
  test('v4: the builder sends what it is given plus the reviewed defaults; plain JSON PATCH; relative hrefs are accepted', () => {
    const v4 = client('v4');
    const r = RESOURCES[0];
    assert.deepStrictEqual(v4.build(r, { name: 'n' }), Object.assign({}, SUITE.resources[r].v4.defaults, { name: 'n' }));
    assert.strictEqual(v4.patchContentType(), 'application/json');
    assert.deepStrictEqual(validateResource('v4', r, { id: 'c', href: `/r1${SUITE.basePaths.v4}/${SUITE.resources[r].v4.path}/c` }), []);
  });
}

test('test names carry the run id; warning headers split into one value per warning', () => {
  assert.strictEqual(client(VERSIONS[0]).testName('Thing'), 'Thing [bdd-test]');
  const r = new @@Api@@Response(VERSIONS[0], 'GET', 'u', { status: 200, headers: { 'x-tmf-compatibility-warning': 'W-A; resource=x/1; paths=a,b; see=u, W-B; resource=x/1; paths=c; see=u' } }, []);
  assert.deepStrictEqual(r.compatibilityWarnings(), ['W-A; resource=x/1; paths=a,b; see=u', 'W-B; resource=x/1; paths=c; see=u']);
});

test('aliases and content checks', () => {
  assert.strictEqual(resolveText({ named: { a: { id: 'i1', name: 'n' } } }, '{{id:a}}/{{name:a}}'), 'i1/n');
  assert.deepStrictEqual(missingContent({ a: 1, b: [{ c: 2 }] }, { a: 1, b: [{ c: 2, d: 3 }], e: 4 }), []);
  assert.deepStrictEqual(missingContent({ a: 1 }, { a: '1' }), ['a: sent 1, got "1"']);
});

test(`the compatibility counter <component>_${API.toLowerCase()}_compatibility_total is read and summed by label`, () => {
  const name = `r1_x_${API.toLowerCase()}_compatibility_total`;
  const text = [`# TYPE ${name} counter`, `${name}{code="W-A",kind="warning",resource="r",operation="read"} 3`,
    `${name}{code="W-A",kind="warning",resource="s",operation="read"} 2`, 'r1_x_api_requests_total{code="200"} 9'].join('\n');
  const series = parseCompatibilityCounter(text);
  assert.strictEqual(series.length, 2);
  assert.strictEqual(total(series, { code: 'W-A' }), 5);
  assert.strictEqual(total(series, { code: 'W-A', resource: 's' }), 2);
});
