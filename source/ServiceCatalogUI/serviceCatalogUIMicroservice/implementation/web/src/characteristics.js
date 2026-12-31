// Reads TM Forum characteristic specifications the way a person would, and changes them without
// touching the attributes that the interface does not show.

/** The list attributes that hold characteristics, and where each keeps its possible values. */
const VALUES_KEY = { CharacteristicSpecification: 'characteristicValueSpecification', FeatureSpecificationCharacteristic: 'featureSpecCharacteristicValue' };
export const CHARACTERISTIC_LISTS = { specCharacteristic: 'CharacteristicSpecification', featureSpecCharacteristic: 'FeatureSpecificationCharacteristic' };
export const isCharacteristic = (definitionName) => Object.hasOwn(VALUES_KEY, definitionName || '');
export const valuesKeyOf = (definitionName) => VALUES_KEY[definitionName];

/** The types that can be chosen, by the valueType that is stored for them. */
export const TYPES = { boolean: 'Yes or no', string: 'Text', integer: 'Whole number', number: 'Number', date: 'Date', dateTime: 'Date and time' };
const SPELLINGS = {
  string: ['string', 'text'],
  boolean: ['boolean', 'bool'],
  integer: ['integer', 'int', 'long'],
  number: ['number', 'numeric', 'decimal', 'float', 'double'],
  date: ['date'],
  dateTime: ['datetime', 'timestamp'],
};

/** Which ends of a range belong to it, by the rangeInterval that is stored. */
export const INTERVALS = { closed: 'Both ends', closedBottom: 'Only the lowest', closedTop: 'Only the highest', open: 'Neither end' };

const isSet = (value) => value !== undefined && value !== null && value !== '';
export const isRange = (entry) => 'valueFrom' in entry || 'valueTo' in entry;
export const isNumeric = (type) => type === 'integer' || type === 'number';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function typeOf(valueType, entries) {
  if (isSet(valueType)) {
    const plain = String(valueType).toLowerCase().replace(/[-_\s]/g, '');
    return Object.keys(SPELLINGS).find((type) => SPELLINGS[type].includes(plain));
  }
  const values = entries.map((entry) => entry.value).filter(isSet);
  if (values.length && values.every((value) => typeof value === 'boolean')) return 'boolean';
  if (entries.some(isRange) || (values.length && values.every((value) => typeof value === 'number'))) return 'number';
  return values.some((value) => typeof value === 'object') ? undefined : 'string';
}

/** Catalogs from other systems often store true and 25 as text. */
function read(type, value) {
  if (type === 'boolean' && /^(true|false)$/i.test(value)) return String(value).toLowerCase() === 'true';
  if (isNumeric(type) && typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return value;
}

const SIMPLE = ['valueType', 'value', 'isDefault', 'unitOfMeasure', 'valueFrom', 'valueTo', 'rangeInterval', '@type', '@baseType', '@schemaLocation'];

/**
 * What a characteristic means:
 *   type      a key of TYPES, or undefined for a type that the interface does not know
 *   mode      "any" value, one of a "list", or a number in a "range"
 *   options   the listed values, as { value, unit, isDefault, index }
 *   ranges    the ranges, as stored
 *   defaults  the default values
 *   fixed     there is only one possible value
 *   many      a service can have several values
 *   simple    the form for characteristics can hold everything in it
 */
export function interpret(characteristic, valuesKey) {
  const entries = Array.isArray(characteristic[valuesKey]) ? characteristic[valuesKey] : [];
  const type = typeOf(characteristic.valueType, entries);
  const ranges = entries.filter(isRange);
  const options = entries.map((entry, index) => ({ value: read(type, entry.value), unit: entry.unitOfMeasure, isDefault: entry.isDefault === true, index }))
    .filter(({ index }) => !isRange(entries[index]));
  const defaults = options.filter((option) => option.isDefault);

  // When other values are allowed, a list with only the default in it does not limit anything.
  const onlyDefault = characteristic.extensible === true && options.length === 1 && defaults.length === 1;
  const mode = ranges.length ? 'range' : options.length && !(onlyDefault && type !== 'boolean') ? 'list' : 'any';
  const units = new Set(entries.map((entry) => entry.unitOfMeasure || ''));
  const many = characteristic.maxCardinality > 1;
  const simple = Boolean(type)
    && entries.every((entry) => Object.keys(entry).every((key) => SIMPLE.includes(key) || !isSet(entry[key])) && !(isRange(entry) && isSet(entry.value))
      && (!isSet(entry.value) || typeof entry.value !== 'object'))
    && units.size <= 1
    && (mode !== 'range' || (isNumeric(type) && ranges.length === 1 && options.length <= 1 && options.length === defaults.length))
    && (type !== 'boolean' || new Set(options.map((option) => option.value)).size === options.length)
    && (many || defaults.length <= 1);

  return {
    type, mode, options, ranges, defaults, many, simple, unit: entries[0]?.unitOfMeasure,
    fixed: mode === 'list' && options.length === 1 && characteristic.extensible !== true,
  };
}

/** How many values are needed, or nothing for the usual case of exactly one. */
export function countText({ minCardinality: min, maxCardinality: max }) {
  if (max > 1) {
    if (!min) return min === 0 ? `Optional, up to ${max} values` : `Up to ${max} values`;
    return min === max ? `${min} values` : `${min} to ${max} values`;
  }
  if (min > 1) return `At least ${min} values`;
  return min === 0 ? 'Optional' : '';
}

/** "2 to 4094", or "More than 0, up to 10 Mbps" when an end is not part of the range. */
export function rangeText({ valueFrom: from, valueTo: to, rangeInterval, unitOfMeasure }) {
  const interval = String(rangeInterval || 'closed').toLowerCase();
  const above = isSet(from) && ['open', 'closedtop'].includes(interval);
  const below = isSet(to) && ['open', 'closedbottom'].includes(interval);
  const unit = unitOfMeasure ? ` ${unitOfMeasure}` : '';
  if (!isSet(from) && !isSet(to)) return 'Any number';
  if (!isSet(from)) return `${below ? 'Less than' : 'Up to'} ${to}${unit}`;
  if (!isSet(to)) return `${above ? 'More than' : 'At least'} ${from}${unit}`;
  if (!above && !below) return `${from} to ${to}${unit}`;
  return `${above ? `More than ${from}` : `From ${from}`}, ${below ? `less than ${to}` : `up to ${to}`}${unit}`;
}

function inRange(value, { valueFrom: from, valueTo: to, rangeInterval }) {
  const interval = String(rangeInterval || 'closed').toLowerCase();
  if (isSet(from) && (['open', 'closedtop'].includes(interval) ? value <= from : value < from)) return false;
  return !(isSet(to) && (['open', 'closedbottom'].includes(interval) ? value >= to : value > to));
}

// ---- Changes. Each returns a new characteristic. ----

export const blankCharacteristic = () => ({ valueType: 'string', configurable: true, minCardinality: 1, maxCardinality: 1 });

const entriesOf = (characteristic, key) => characteristic[key] || [];
const newEntry = (characteristic, key, extra) => {
  const unit = entriesOf(characteristic, key)[0]?.unitOfMeasure;
  return { valueType: characteristic.valueType, ...(unit && { unitOfMeasure: unit }), ...extra };
};

/** Marks the values at these positions of the stored list as the defaults, and no others. */
export function setDefaults(characteristic, key, indexes) {
  return {
    ...characteristic,
    [key]: entriesOf(characteristic, key).map((entry, i) => {
      if (indexes.includes(i)) return { ...entry, isDefault: true };
      return entry.isDefault ? { ...entry, isDefault: false } : entry;
    }),
  };
}

/** Sets the default when it is not one of a list of values. Undefined removes it. */
export function setFreeDefault(characteristic, key, value) {
  const { mode, options } = interpret(characteristic, key);
  const entries = entriesOf(characteristic, key);
  const at = options[0]?.index;
  let next;
  if (!isSet(value)) next = entries.filter((_, i) => i !== at);
  else if (at === undefined) next = [...entries, newEntry(characteristic, key, { value, isDefault: true })];
  else next = entries.map((entry, i) => (i === at ? { ...entry, value } : entry));
  // Without this, the default would be the only value allowed.
  return { ...characteristic, [key]: next, ...(mode === 'any' && { extensible: isSet(value) ? true : undefined }) };
}

/** A yes-or-no default. Both answers stay possible. */
export function setBooleanDefault(characteristic, key, value) {
  const { options } = interpret(characteristic, key);
  const entries = [...entriesOf(characteristic, key)];
  if (value !== undefined) {
    for (const answer of [true, false]) if (!options.some((option) => option.value === answer)) entries.push(newEntry(characteristic, key, { value: answer, isDefault: false }));
  }
  const complete = { ...characteristic, [key]: entries };
  return setDefaults(complete, key, value === undefined ? [] : [interpret(complete, key).options.find((option) => option.value === value).index]);
}

export function setValue(characteristic, key, index, value) {
  return { ...characteristic, [key]: entriesOf(characteristic, key).map((entry, i) => (i === index ? { ...entry, value } : entry)) };
}
export const addValue = (characteristic, key) => ({ ...characteristic, [key]: [...entriesOf(characteristic, key), newEntry(characteristic, key, { value: undefined })] });
export const removeValue = (characteristic, key, index) => ({ ...characteristic, [key]: entriesOf(characteristic, key).filter((_, i) => i !== index) });
export const setUnit = (characteristic, key, unit) => ({ ...characteristic, [key]: entriesOf(characteristic, key).map((entry) => ({ ...entry, unitOfMeasure: unit })) });
export const setRange = (characteristic, key, change) => ({ ...characteristic, [key]: entriesOf(characteristic, key).map((entry) => (isRange(entry) ? { ...entry, ...change } : entry)) });

/** Switches between any value, a list and a range, and keeps the default where it still fits. */
export function setMode(characteristic, key, mode) {
  const { type, options, defaults, mode: before } = interpret(characteristic, key);
  if (mode === before && !(type === 'boolean')) return characteristic;
  const entries = entriesOf(characteristic, key);
  const base = { ...characteristic, extensible: undefined };
  if (type === 'boolean') {
    if (mode === 'any') return setBooleanDefault({ ...base, [key]: [] }, key, defaults[0]?.value);
    return { ...base, [key]: [newEntry(characteristic, key, { value: defaults[0]?.value ?? options[0]?.value ?? true, isDefault: true })] };
  }
  const kept = defaults.slice(0, 1).map(({ index }) => entries[index]);
  if (mode === 'list') return { ...base, [key]: kept.length ? kept : [newEntry(characteristic, key, { value: undefined })] };
  if (mode === 'range') return { ...base, [key]: [newEntry(characteristic, key, { valueFrom: undefined, valueTo: undefined, rangeInterval: 'closed' }), ...kept] };
  return { ...base, [key]: kept, extensible: kept.length ? true : undefined };
}

/** Changes the type. Values that mean the same in the new type are kept. */
export function setType(characteristic, key, valueType) {
  const { type } = interpret(characteristic, key);
  if (type === valueType) return characteristic;
  const entries = entriesOf(characteristic, key);
  const convert = (entry) => {
    if (isRange(entry)) return isNumeric(valueType) ? entry : undefined;
    if (!isSet(entry.value)) return undefined;
    if (valueType === 'string') return type === 'boolean' ? undefined : { ...entry, value: String(entry.value), unitOfMeasure: undefined };
    if (!isNumeric(valueType)) return undefined;
    const value = typeof entry.value === 'boolean' || !String(entry.value).trim() ? NaN : Number(entry.value);
    return (valueType === 'integer' ? Number.isInteger(value) : Number.isFinite(value)) ? { ...entry, value } : undefined;
  };
  const converted = entries.map(convert);
  // Part of a list would silently change what is allowed.
  const next = converted.includes(undefined) ? [] : converted.map((entry) => ({ ...entry, valueType }));
  return {
    ...characteristic, valueType, [key]: next,
    ...(!next.length && { extensible: undefined }), ...(valueType !== 'string' && { regex: undefined }),
  };
}

/** Messages by the part of the form they belong to. Unchanged characteristics are left alone. */
export function validateCharacteristics(list, key, original = []) {
  const errors = {};
  list.forEach((characteristic, i) => {
    if (!characteristic || original.some((old) => same(old, characteristic))) return;
    const report = (part, message) => { errors[`${i}.${part}`] ||= message; };
    const { name, minCardinality: min, maxCardinality: max, regex } = characteristic;
    if (!name?.trim()) report('name', 'Required');
    else if (list.some((other, j) => j !== i && other?.name === name)) report('name', 'Another characteristic has this name');
    if (isSet(min) && isSet(max) && min > max) report('count', 'The lowest number of values is above the highest');
    if (min < 0 || max < 1) report('count', 'Enter 0 or more for the lowest, and 1 or more for the highest');

    const { type, mode, options, ranges, defaults, simple } = interpret(characteristic, key);
    if (!simple) return;
    const wrong = (value) => (isNumeric(type) && typeof value !== 'number' ? 'Enter a number'
      : type === 'integer' && !Number.isInteger(value) ? 'Enter a whole number' : undefined);
    if (mode === 'list') {
      options.forEach(({ value, index }) => {
        if (!isSet(value)) report(`values.${index}`, 'Enter a value, or remove it');
        else if (wrong(value)) report(`values.${index}`, wrong(value));
        else if (options.some((other) => other.index < index && other.value === value)) report(`values.${index}`, 'This value is already in the list');
      });
    }
    if (mode === 'range') {
      const { valueFrom: from, valueTo: to } = ranges[0];
      if (!isSet(from) && !isSet(to)) report('range', 'Enter the lowest value, the highest value or both');
      else if ([from, to].some((end) => isSet(end) && !Number.isInteger(end))) report('range', 'The API only takes whole numbers here');
      else if (isSet(from) && isSet(to) && from > to) report('range', 'The lowest value is above the highest');
    }
    if (mode !== 'list') {
      for (const { value } of defaults) {
        if (type === 'boolean') continue;
        if (wrong(value)) report('default', wrong(value));
        else if (mode === 'range' && !errors[`${i}.range`] && !inRange(value, ranges[0])) report('default', `Not in the range: ${rangeText(ranges[0])}`);
      }
    }
    if (regex && type === 'string') {
      let pattern;
      try { pattern = new RegExp(regex); } catch { report('regex', 'This is not a valid regular expression'); }
      const bad = pattern && options.find(({ value }) => isSet(value) && !pattern.test(value));
      if (bad) report(mode === 'list' ? `values.${bad.index}` : 'default', 'Does not match the pattern');
    }
  });
  return errors;
}
