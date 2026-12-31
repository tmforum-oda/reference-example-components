import { expect, test } from 'vitest';
import { addressOf, createLog, span } from '../server/log.js';
import { describeClaim, describeHeader } from '../web/src/tokenFields.js';
import { claimText, filterLog, mergeLog } from '../web/src/log.js';

test.each([[0, '0 s'], [-5, '0 s'], [59400, '59 s'], [60000, '1 min'], [252000, '4 min 12 s'], [3600000, '1 h'], [9000000, '2 h 30 min']])('%i ms is %s', (ms, text) => {
  expect(span(ms)).toBe(text);
});

test('the log keeps the newest calls', () => {
  const log = createLog();
  for (let i = 0; i < 350; i += 1) log.add({ to: 'component', text: 'x' });
  expect(log.after(0)).toHaveLength(300);
  expect(log.after(349).map(({ id }) => id)).toEqual([350]);
});

test('merges overlapping reads, and filters', () => {
  const [a, b, c] = [{ id: 1, to: 'identityProvider' }, { id: 2, to: 'component', rejected: true }, { id: 3, to: 'component', noPermission: true }];
  const merged = mergeLog([a, b], [b, c]);
  expect(merged).toEqual([a, b, c]);
  expect(['all', 'identityProvider', 'component', 'rejected'].map((filter) => filterLog(merged, filter).length)).toEqual([3, 1, 2, 2]);
});

test('an address has no query, user name or password', () => {
  expect(addressOf('https://user:pass@host:8443/a/v5/b?code=1#c')).toBe('https://host:8443/a/v5/b');
});

test('a claim shows its value, and a time also as a date', () => {
  expect(claimText('exp', 1798392000)).toMatch(/^1798392000 \(.*2026.*\)$/);
  expect(claimText('n', 1798392000)).toBe('1798392000');
  expect(claimText('email_verified', true)).toBe('true');
  expect(claimText('aud', ['a'])).toBe('[\n  "a"\n]');
});

test('token fields are described, and the type of the token differs from the type of its format', () => {
  expect(describeHeader('kid')).toMatch(/^Key ID/);
  expect(describeHeader('typ')).not.toBe(describeClaim('typ'));
  expect(describeClaim('department')).toMatch(/not a standard field/);
  expect(describeClaim('constructor')).toMatch(/not a standard field/);
});
