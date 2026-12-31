import { TYPES, countText, interpret, rangeText } from './characteristics.js';
import { label } from './resources.js';
import { formatDate, looksLikeDate } from './ui.jsx';

// Characteristics are named in code style, and are often abbreviations.
const SPELLINGS = { wifi: 'Wi-Fi', ...Object.fromEntries(['API', 'APN', 'DNS', 'EID', 'ICCID', 'ID', 'IMEI', 'IMSI', 'IP', 'MAC', 'MSISDN', 'ONT', 'PIN', 'QOS', 'SIM', 'SLA', 'SMS', 'SSID', 'URL', 'VLAN', 'VPN'].map((word) => [word.toLowerCase(), word])) };

/** "wifiCalling" becomes "Wi-Fi calling", and "vlanId" becomes "VLAN ID". */
export const nameText = (name) => label(name).replace(/[a-z]+/gi, (word) => (Object.hasOwn(SPELLINGS, word.toLowerCase()) ? SPELLINGS[word.toLowerCase()] : word));

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

/** A characteristic value as text, with its unit. */
export function valueText(value, unit) {
  let text = String(value);
  if (typeof value === 'boolean') text = value ? 'Yes' : 'No';
  else if (value !== null && typeof value === 'object') text = JSON.stringify(value);
  else if (looksLikeDate(value)) text = formatDate(value);
  else if (/^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value))) text = DAY.format(new Date(value));
  return unit ? `${text} ${unit}` : text;
}

const SHOWN = ['name', 'description', 'valueType', 'configurable', 'extensible', 'isUnique', 'minCardinality', 'maxCardinality', 'regex', '@type', '@baseType', '@schemaLocation'];
const RELATIONSHIPS = ['charSpecRelationship', 'featureSpecCharRelationship'];
const RELATIONSHIP_PARTS = ['name', 'relationshipType', '@type', '@baseType', '@schemaLocation'];
const VALUE_PARTS = ['value', 'valueType', 'isDefault', 'unitOfMeasure', 'valueFrom', 'valueTo', 'rangeInterval', '@type', '@baseType', '@schemaLocation'];
const only = (parts) => (entry) => Object.keys(entry).every((key) => parts.includes(key));

/** Splits off what the short form cannot say, so that nothing stored goes unseen. */
function remainder(characteristic, valuesKey) {
  return Object.fromEntries(Object.entries(characteristic).filter(([key, value]) => {
    if (SHOWN.includes(key) || value === null || value === '') return false;
    if (key === valuesKey) return !value.every(only(VALUE_PARTS));
    if (RELATIONSHIPS.includes(key)) return !value.every((entry) => entry.name && only(RELATIONSHIP_PARTS)(entry));
    return true;
  }));
}

/** Characteristics as one short row each. "renderRest" shows attributes that have no short form. */
export function CharacteristicTable({ list, valuesKey, renderRest }) {
  return (
    <table className="characteristics">
      <thead><tr><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
      <tbody>
        {list.map((characteristic, i) => {
          const rest = remainder(characteristic, valuesKey);
          return (
            // eslint-disable-next-line react/no-array-index-key -- names can repeat
            <tr key={i}>
              <th scope="row" title={characteristic.name}>
                {characteristic.name ? nameText(characteristic.name) : 'Unnamed'}
                {characteristic.description && <p>{characteristic.description}</p>}
              </th>
              <td>
                <Values characteristic={characteristic} valuesKey={valuesKey} />
                <Notes characteristic={characteristic} valuesKey={valuesKey} />
                {Object.keys(rest).length > 0 && renderRest(rest)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Values({ characteristic, valuesKey }) {
  const { type, mode, options, ranges, fixed } = interpret(characteristic, valuesKey);
  if (fixed) return <span>{valueText(options[0].value, options[0].unit)}</span>;
  const listed = type === 'boolean' && !options.length ? [{ value: true }, { value: false }] : options;
  const anything = mode === 'any' && type !== 'boolean';
  return (
    <div className="options">
      {anything && <span>{TYPES[type] || (characteristic.valueType ? label(characteristic.valueType) : 'Any value')}</span>}
      {ranges.map((range, i) => <span key={i}>{rangeText(range)}</span>)}
      {listed.map((option, i) => (
        <span key={i} className="option" data-default={option.isDefault || undefined}>{valueText(option.value, option.unit)}{option.isDefault && <small> default</small>}</span>
      ))}
    </div>
  );
}

function Notes({ characteristic, valuesKey }) {
  const { mode, fixed } = interpret(characteristic, valuesKey);
  const related = RELATIONSHIPS.flatMap((key) => characteristic[key] || []).filter((entry) => entry.name);
  const notes = [
    countText(characteristic),
    characteristic.configurable === false && !fixed && 'Not configurable',
    characteristic.extensible && mode !== 'any' && 'Other values allowed',
    characteristic.isUnique && 'Unique',
    ...related.map((entry) => `${entry.relationshipType ? label(entry.relationshipType) : 'Related'}: ${nameText(entry.name)}`),
  ].filter(Boolean);
  if (!notes.length && !characteristic.regex) return null;
  return (
    <p className="notes">
      {notes.map((note) => <span key={note}>{note}</span>)}
      {characteristic.regex && <span>Pattern <code>{characteristic.regex}</code></span>}
    </p>
  );
}
