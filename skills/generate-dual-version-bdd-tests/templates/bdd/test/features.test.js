'use strict';

// Every JSON body a feature creates a resource with is a valid create body for the
// version that sends it (after the client adds @type and its FVO defaults), so a
// scenario fails for what it is about, not for a bad payload. Bodies sent to be
// refused by the server itself (a v5 create expecting 400 or 422) are not checked.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { validate } = require('../clients/schemas');
const { SUITE, loadConfig, nameAttr } = require('../support/config');

const deps = { config: loadConfig({}), http: {}, runId: 'bdd-test' };
const CLIENTS = { v4: () => require('../clients/@@Api@@V4Client').@@Api@@V4Client, v5: () => require('../clients/@@Api@@V5Client').@@Api@@V5Client };
const FEATURES = path.join(__dirname, '..', 'features');
const CREATE = /^\s*(?:When|Given|And) the '(v4|v5)' client (creates|has created) the '(\w+)' '([^']+)' with:\s*$/;

function bodies(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const out = [];
  let skip = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*@SkipTest/.test(lines[i])) skip = true;
    else if (/^\s*(Scenario|Rule|Background)/.test(lines[i]) && !/^\s*@/.test(lines[i - 1] || '')) skip = false;
    const m = CREATE.exec(lines[i]);
    if (!m || skip || !/^\s*"""\s*$/.test(lines[i + 1] || '')) continue;
    let j = i + 2;
    const json = [];
    while (j < lines.length && !/^\s*"""\s*$/.test(lines[j])) json.push(lines[j++]);
    const next = lines.slice(j + 1).find(l => l.trim() && !/^\s*(And|When) the '(v4|v5)' client creates/.test(l)) || '';
    const refused = /response status is (4\d\d)/.exec(next);
    out.push({ line: i + 1, version: m[1], kind: m[3], alias: m[4], json: json.join('\n'), refusedByServer: m[1] === 'v5' && refused });
  }
  return out;
}

for (const file of fs.existsSync(FEATURES) ? fs.readdirSync(FEATURES).filter(f => f.endsWith('.feature')) : []) {
  const found = bodies(path.join(FEATURES, file)).filter(b => !b.refusedByServer);
  if (!found.length) continue;
  test(`${file}: every create body is valid for its version`, () => {
    const problems = [];
    for (const b of found) {
      const text = b.json.replace(/\{\{(id|name):([^}]+)\}\}/g, (_, what, alias) => `${what}-${alias.trim().replace(/\s+/g, '-')}`);
      let attributes;
      try { attributes = JSON.parse(text); } catch (e) { problems.push(`line ${b.line}: not JSON (${e.message})`); continue; }
      const client = new (CLIENTS[b.version]())(deps);
      if (attributes[nameAttr(b.kind)] === undefined) attributes[nameAttr(b.kind)] = client.testName(b.alias);
      const r = SUITE.resources[b.kind] && SUITE.resources[b.kind][b.version];
      if (!r) { problems.push(`line ${b.line}: no ${b.version} resource '${b.kind}'`); continue; }
      const errors = validate(b.version, r.create || r.fvo || r.schema, client.build(b.kind, attributes));
      if (errors.length) problems.push(`line ${b.line} (${b.version} ${b.kind} '${b.alias}'): ${errors.join('; ')}`);
    }
    assert.deepStrictEqual(problems, []);
  });
}
