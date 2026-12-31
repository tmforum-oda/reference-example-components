import { describe, expect, test } from 'vitest';
import {
  blankCharacteristic, countText, interpret, rangeText, setBooleanDefault, setDefaults, setFreeDefault, setMode, setType, setValue, validateCharacteristics,
} from '../web/src/characteristics.js';
import { prune, validate } from '../web/src/schema.js';

const KEY = 'characteristicValueSpecification';
const one = { minCardinality: 1, maxCardinality: 1 };
const make = (valueType, values, more) => ({ name: 'c', valueType, ...one, ...(values && { [KEY]: values.map((v) => ({ valueType, ...v })) }), ...more });
const read = (characteristic) => interpret(characteristic, KEY);

const wifi = make('boolean', [{ value: true, isDefault: true }, { value: false, isDefault: false }]);
const data = make('integer', [{ value: 25, unitOfMeasure: 'GB', isDefault: true }, { value: 100, unitOfMeasure: 'GB', isDefault: false }]);
const devices = make('integer', [{ valueFrom: 1, valueTo: 10, rangeInterval: 'closed' }, { value: 5, isDefault: true }]);

describe('interpret', () => {
  test('yes or no', () => expect(read(wifi)).toMatchObject({ type: 'boolean', fixed: false, simple: true, defaults: [{ value: true }] }));
  test('a list with a unit', () => expect(read(data)).toMatchObject({ mode: 'list', unit: 'GB', simple: true }));
  test('a range with a default', () => expect(read(devices)).toMatchObject({ mode: 'range', simple: true, defaults: [{ value: 5 }] }));
  test('one listed value is the only one possible', () => expect(read(make('string', [{ value: 'XGS-PON' }])).fixed).toBe(true));
  test('unless other values are allowed', () => expect(read(make('string', [{ value: 'a', isDefault: true }], { extensible: true }))).toMatchObject({ mode: 'any', fixed: false }));
  test('values stored as text', () => {
    expect(read(make('Boolean', [{ value: 'true' }, { value: 'False' }])).options.map((o) => o.value)).toEqual([true, false]);
    expect(read(make('numeric', [{ value: '25' }])).options[0].value).toBe(25);
  });
  test('a missing type follows from the values', () => {
    expect(read({ [KEY]: [{ value: true }] }).type).toBe('boolean');
    expect(read({ [KEY]: [{ valueFrom: 1 }] }).type).toBe('number');
    expect(read({}).type).toBe('string');
  });
  test.each([
    ['an unknown type', make('object')],
    ['different units', make('integer', [{ value: 1, unitOfMeasure: 'GB' }, { value: 500, unitOfMeasure: 'MB' }])],
    ['two ranges', make('integer', [{ valueFrom: 1 }, { valueTo: 0 }])],
    ['a value with its own period', make('string', [{ value: 'a', validFor: { endDateTime: 'x' } }])],
    ['an object as value', make('string', [{ value: { a: 1 } }])],
  ])('%s needs the full form', (_, characteristic) => expect(read(characteristic).simple).toBe(false));
});

test('exactly one value is not worth saying', () => {
  expect([[1, 1], [0, 1], [1, 5], [0, 5], [3, 3], [2, undefined], [undefined, undefined]].map(([minCardinality, maxCardinality]) => countText({ minCardinality, maxCardinality })))
    .toEqual(['', 'Optional', '1 to 5 values', 'Optional, up to 5 values', '3 values', 'At least 2 values', '']);
});

test('ranges', () => {
  expect(rangeText({ valueFrom: 1, valueTo: 500, unitOfMeasure: 'MB', rangeInterval: 'closed' })).toBe('1 to 500 MB');
  expect(rangeText({ valueFrom: 0, valueTo: 10, rangeInterval: 'open' })).toBe('More than 0, less than 10');
  expect(rangeText({ valueFrom: 0, valueTo: 10, rangeInterval: 'closedBottom' })).toBe('From 0, less than 10');
  expect(rangeText({ valueFrom: 0 })).toBe('At least 0');
});

describe('changes', () => {
  test('a default only moves the flag', () => {
    const off = setBooleanDefault(wifi, KEY, false);
    expect(off[KEY]).toEqual([{ valueType: 'boolean', value: true, isDefault: false }, { valueType: 'boolean', value: false, isDefault: true }]);
    expect(setBooleanDefault(off, KEY, true)).toEqual(wifi);
    expect(setDefaults(data, KEY, [1])[KEY].map((v) => v.isDefault)).toEqual([false, true]);
  });
  test('a yes-or-no default keeps both answers possible', () => {
    expect(read(setBooleanDefault(make('boolean'), KEY, false)).options).toHaveLength(2);
  });
  test('a default for free text does not limit the text', () => {
    const text = setFreeDefault(make('string'), KEY, 'a');
    expect(text.extensible).toBe(true);
    expect(read(text)).toMatchObject({ mode: 'any', defaults: [{ value: 'a' }] });
    expect(prune(setFreeDefault(text, KEY, undefined))).toEqual(make('string'));
  });
  test('a default in a range keeps the range', () => {
    expect(setFreeDefault(devices, KEY, 7)[KEY]).toEqual([devices[KEY][0], { valueType: 'integer', value: 7, isDefault: true }]);
    expect(setFreeDefault(devices, KEY, undefined)[KEY]).toEqual([devices[KEY][0]]);
  });
  test('a list becomes a range and back with its default', () => {
    const range = setMode(data, KEY, 'range');
    expect(read(range)).toMatchObject({ mode: 'range', unit: 'GB', defaults: [{ value: 25 }] });
    expect(read(setMode(range, KEY, 'list')).options.map((o) => o.value)).toEqual([25]);
  });
  test('a yes-or-no value can be fixed and freed', () => {
    const fixed = setMode(wifi, KEY, 'list');
    expect(read(fixed).fixed).toBe(true);
    expect(read(setMode(fixed, KEY, 'any')).options).toHaveLength(2);
  });
  test('a new type keeps only values that all fit it', () => {
    expect(read(setType(make('string', [{ value: '1' }, { value: '2' }]), KEY, 'integer')).options.map((o) => o.value)).toEqual([1, 2]);
    expect(setType(make('string', [{ value: '1' }, { value: 'x' }], { regex: '.' }), KEY, 'integer')).toMatchObject({ [KEY]: [], regex: undefined });
  });
});

describe('validateCharacteristics', () => {
  const check = (characteristic, original) => validateCharacteristics([characteristic], KEY, original);
  test('accepts the usual kinds', () => expect([wifi, data, devices].map((c) => check(c))).toEqual([{}, {}, {}]));
  test('a new one needs a name', () => expect(check(blankCharacteristic())).toEqual({ '0.name': 'Required' }));
  test('names are not repeated', () => expect(validateCharacteristics([wifi, data], KEY)).toHaveProperty('1.name'));
  test('a default is in the range', () => expect(check(setFreeDefault(devices, KEY, 11))).toEqual({ '0.default': 'Not in the range: 1 to 10' }));
  test('a default matches the pattern', () => expect(check(setFreeDefault(make('string', undefined, { regex: '^\\d+$' }), KEY, 'x'))).toHaveProperty('0.default'));
  test('listed values are filled in and different', () => {
    expect(check(setValue(data, KEY, 1, undefined))).toHaveProperty('0.values.1');
    expect(check(setValue(data, KEY, 1, 25))).toHaveProperty('0.values.1');
  });
  test('what was stored already does not stop other changes', () => {
    const bad = setFreeDefault(devices, KEY, 11);
    expect(check(bad, [bad])).toEqual({});
  });
  test('runs as part of the form, also inside features', () => {
    const list = { type: 'array', items: { $ref: '#/definitions/CharacteristicSpecification' } };
    const spec = { definitions: { CharacteristicSpecification: { properties: { name: { type: 'string' } } } } };
    expect(validate(spec, { properties: { specCharacteristic: list } }, { specCharacteristic: [blankCharacteristic()] })).toEqual({ 'specCharacteristic.0.name': 'Required' });
    expect(validate(spec, { properties: { f: { type: 'array', items: { properties: { cs: list } } } } }, { f: [{ cs: [blankCharacteristic()] }] })).toEqual({ 'f.0.cs.0.name': 'Required' });
  });
});
