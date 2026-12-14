'use strict';

// enumMap on its own (TMF639 administrativeState: v4 shutdown is v5 shuttingDown).

const test = require('node:test');
const assert = require('node:assert');
const r = require('../lib/rules');

const rc = () => ({ api: 'TMFX', code: c => `TMFX-COMPAT-${c}`, out: { warnings: [], problems: [], omitted: [] } });
const rule = r.enumMap({ attr: 'state', map: { shutdown: 'shuttingDown' },
                         v4Values: ['locked', 'retired', 'shutdown'], v5Values: ['archived', 'locked', 'shuttingDown'] });

test('a renamed value is mapped both ways; a value both allow passes through', () => {
  const c = rc();
  const doc = { state: 'shutdown' };
  rule.toV5(doc, c);
  assert.strictEqual(doc.state, 'shuttingDown');
  rule.toV4(doc, c);
  assert.strictEqual(doc.state, 'shutdown');
  const same = { state: 'locked' };
  rule.toV5(same, c);
  rule.toV4(same, c);
  assert.strictEqual(same.state, 'locked');
  assert.deepStrictEqual([c.out.problems, c.out.warnings], [[], []]);
});

test('a v4 value with no v5 value is a 422 problem', () => {
  const c = rc();
  rule.toV5({ state: 'retired' }, c);
  assert.deepStrictEqual(c.out.problems.map(p => [p.code, p.path]), [['TMFX-COMPAT-422-ENUM', 'state']]);
});

test('a v5 value with no v4 value is left out of v4 reads with W-ENUM', () => {
  const c = rc();
  const doc = { state: 'archived' };
  rule.toV4(doc, c);
  assert.ok(!('state' in doc));
  assert.deepStrictEqual(c.out.warnings.map(w => [w.code, w.path]), [['W-ENUM', 'state']]);
});

test('a v4 filter on the attribute is mapped, and only on that attribute', () => {
  assert.strictEqual(rule.filterValue('state', 'shutdown'), 'shuttingDown');
  assert.strictEqual(rule.filterValue('other', 'shutdown'), 'shutdown');
  const nested = r.enumMap({ at: 'part[]', attr: 'state', map: { shutdown: 'shuttingDown' } });
  assert.strictEqual(nested.filterValue('part.state', 'shutdown'), 'shuttingDown');
});
