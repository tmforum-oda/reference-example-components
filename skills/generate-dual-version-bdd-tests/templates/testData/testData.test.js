'use strict';

// The test data renders as a valid create body in every version, and its names can
// be used in list filters (no commas).

const test = require('node:test');
const assert = require('node:assert');
const data = require('../testData');
const { validate } = require('../clients/schemas');
const { SUITE, VERSIONS, RESOURCES } = require('../support/config');
const { loadConfig } = require('../support/config');

const deps = { config: loadConfig({}), http: {}, runId: 'bdd-test' };
const CLIENTS = { v4: () => require('../clients/@@Api@@V4Client').@@Api@@V4Client, v5: () => require('../clients/@@Api@@V5Client').@@Api@@V5Client };

// Pretend every entry was created already, with a predictable id
const ctx = { ref: (kind, key) => ({ id: `${kind}-${key}`, name: data.entry(kind, key).name }), name: n => `${n} [bdd-test]` };

test('every resource has test data, and no name has a comma', () => {
  for (const r of RESOURCES) assert.ok(data.keys(r).length > 0, `no test data for ${r}`);
  const withComma = data.everything().map(([k, x]) => data.entry(k, x).name || '').filter(n => n.indexOf(',') >= 0);
  assert.deepStrictEqual(withComma, []);
});

for (const version of VERSIONS) {
  test(`${version}: every entry is a valid ${version} create body`, () => {
    const client = new (CLIENTS[version]())(deps);
    const problems = [];
    for (const [kind, key] of data.everything()) {
      const schema = SUITE.resources[kind][version].create || SUITE.resources[kind][version].fvo;
      if (!schema) continue;
      const errors = validate(version, schema, client.build(kind, data.payload(version, kind, key, ctx)));
      if (errors.length) problems.push(`${kind}/${key}: ${errors.join('; ')}`);
    }
    assert.deepStrictEqual(problems, []);
  });
}
