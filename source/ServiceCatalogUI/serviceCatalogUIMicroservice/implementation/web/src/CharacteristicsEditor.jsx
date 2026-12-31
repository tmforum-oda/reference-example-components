import { useId, useState } from 'react';
import { AboutLink } from './About.jsx';
import { nameText, valueText } from './Characteristics.jsx';
import {
  INTERVALS, TYPES, addValue, blankCharacteristic, countText, interpret, isNumeric, rangeText, removeValue,
  setBooleanDefault, setDefaults, setFreeDefault, setMode, setRange, setType, setUnit, setValue, valuesKeyOf,
} from './characteristics.js';
import { DateInput, Labelled, SchemaFields } from './fields.jsx';

let made = 0;
const newKey = () => { made += 1; return made; };

/** Edits a list of characteristics: a control for each value, with the definition behind it. */
export function CharacteristicsField({ spec, field, title, about, value, onChange, errors, path }) {
  const items = Array.isArray(value) ? value : [];
  const [keys, setKeys] = useState(() => items.map(newKey));
  const [added, setAdded] = useState(null);

  function add() {
    const key = newKey();
    setKeys([...keys, key]);
    setAdded(key);
    onChange([...items, blankCharacteristic()]);
  }
  function remove(i) {
    setKeys(keys.filter((_, j) => j !== i));
    onChange(items.filter((_, j) => j !== i));
  }

  return (
    <fieldset className="group" aria-label={title}>
      <legend>{title}<AboutLink topic={about} /></legend>
      {items.map((item, i) => (
        <Characteristic key={keys[i]} {...{ spec, errors, item }} schema={field.item.schema} definitionName={field.item.definitionName}
          path={`${path}.${i}`} startOpen={keys[i] === added}
          onChange={(next) => onChange(items.map((old, j) => (j === i ? next : old)))} onRemove={() => remove(i)} />
      ))}
      <button type="button" className="quiet" onClick={add}>Add characteristic</button>
    </fieldset>
  );
}

function Characteristic({ spec, schema, definitionName, item, onChange, onRemove, errors, path, startOpen }) {
  const key = valuesKeyOf(definitionName);
  const [open, setOpen] = useState(startOpen);
  const { simple } = interpret(item, key);
  const name = item.name ? nameText(item.name) : 'New characteristic';
  const hidden = Object.keys(errors).some((at) => at.startsWith(`${path}.`) && at !== `${path}.default`);
  const count = countText(item);

  return (
    <div className="characteristic" role="group" aria-label={name}>
      <div className="characteristic-row">
        <div>
          <strong>{name}</strong>
          {item.description && <p className="help">{item.description}</p>}
          {count && <p className="help">{count}</p>}
        </div>
        {simple ? <DefaultControl {...{ item, onChange }} valuesKey={key} error={errors[`${path}.default`]} />
          : <p className="help">This characteristic has settings that need the full form. Open its definition to change it.</p>}
      </div>
      <details open={open || hidden} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Definition</summary>
        <div className="definition">
          {simple ? <Definition {...{ spec, schema, item, onChange, errors, path }} valuesKey={key} />
            : <div className="inline"><SchemaFields spec={spec} schema={schema} value={item} onChange={onChange} errors={errors} nested path={path} definitionName={definitionName} /></div>}
          <button type="button" className="quiet" onClick={onRemove}>Remove this characteristic</button>
        </div>
      </details>
    </div>
  );
}

/** The control for the value itself: which one depends on what the characteristic allows. */
function DefaultControl({ item, valuesKey, onChange, error }) {
  const { type, mode, options, ranges, defaults, fixed, many, unit } = interpret(item, valuesKey);
  const title = fixed ? 'Value' : 'Default';

  if (type === 'boolean') {
    const current = fixed ? options[0].value : defaults[0]?.value;
    const choices = [['Yes', true], ['No', false], ...(fixed ? [] : [['No default', undefined]])];
    return <Segments title={title} choices={choices} value={current}
      onChange={(value) => onChange(fixed ? setValue(item, valuesKey, options[0].index, value) : setBooleanDefault(item, valuesKey, value))} />;
  }

  const listed = options.filter(({ value }) => value !== undefined && value !== '');
  if (mode === 'list' && !fixed) {
    if (many) {
      return (
        <fieldset className="field checks">
          <legend>Defaults</legend>
          {listed.map(({ value, isDefault, index }) => (
            <label key={index}>
              <input type="checkbox" checked={isDefault} onChange={(e) => onChange(setDefaults(item, valuesKey,
                e.target.checked ? [...defaults.map((d) => d.index), index] : defaults.map((d) => d.index).filter((i) => i !== index)))} />
              {valueText(value, unit)}
            </label>
          ))}
        </fieldset>
      );
    }
    return (
      <Labelled title={title} render={(ids) => (
        <select {...ids} value={defaults[0]?.index ?? ''} onChange={(e) => onChange(setDefaults(item, valuesKey, e.target.value === '' ? [] : [Number(e.target.value)]))}>
          <option value="">No default</option>
          {listed.map(({ value, index }) => <option key={index} value={index}>{valueText(value, unit)}</option>)}
        </select>
      )} />
    );
  }

  const current = fixed ? options[0] : defaults[0];
  return (
    <Labelled title={title} error={error} help={mode === 'range' ? rangeText(ranges[0]) : undefined} render={(ids) => (
      <TypedInput ids={ids} type={type} unit={unit} range={ranges[0]} value={current?.value}
        onChange={(value) => onChange(fixed ? setValue(item, valuesKey, options[0].index, value) : setFreeDefault(item, valuesKey, value))} />
    )} />
  );
}

/** A few choices side by side, of which one is on. */
function Segments({ title, choices, value, onChange }) {
  const name = useId();
  return (
    <fieldset className="field segments">
      <legend>{title}</legend>
      <div>
        {choices.map(([text, choice]) => (
          <label key={text}><input type="radio" name={name} checked={value === choice} onChange={() => onChange(choice)} /><span>{text}</span></label>
        ))}
      </div>
    </fieldset>
  );
}

function NumberInput({ value, onChange, ...rest }) {
  return <input type="number" {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
}

function TypedInput({ ids, type, unit, range, value, onChange }) {
  if (isNumeric(type)) {
    return (
      <div className="with-unit">
        <NumberInput {...ids} step={type === 'integer' ? 1 : 'any'} min={range?.valueFrom} max={range?.valueTo} value={value} onChange={onChange} />
        {unit && <span>{unit}</span>}
      </div>
    );
  }
  if (type === 'dateTime') return <DateInput ids={ids} value={value} onChange={(next) => onChange(next || undefined)} />;
  return <input type={type === 'date' ? 'date' : 'text'} {...ids} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />;
}

const COUNTS = { one: 'One, required', optional: 'One, optional', several: 'Several' };
function countKind({ minCardinality: min, maxCardinality: max }) {
  if (min === undefined && max === undefined) return '';
  if (max === 1 && (min === 0 || min === 1)) return min ? 'one' : 'optional';
  return 'several';
}

/** Name, type, allowed values and number of values. */
function Definition({ spec, schema, item, valuesKey, onChange, errors, path }) {
  const { type, mode, options, ranges, fixed, unit } = interpret(item, valuesKey);
  const set = (change) => onChange({ ...item, ...change });
  const count = countKind(item);
  const text = (name) => ({ value: item[name] ?? '', onChange: (e) => set({ [name]: e.target.value }) });
  const handled = ['name', 'description', 'valueType', 'minCardinality', 'maxCardinality', 'regex', 'extensible', valuesKey];
  const others = { ...schema, required: [], properties: Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !handled.includes(name))) };

  return (
    <>
      <div className="inline">
        <Labelled title="Name" required error={errors[`${path}.name`]} render={(ids) => <input type="text" {...ids} {...text('name')} />} />
        <Labelled title="Description" render={(ids) => <input type="text" {...ids} {...text('description')} />} />
        <Labelled title="Type of value" render={(ids) => (
          <select {...ids} value={type} onChange={(e) => onChange(setType(item, valuesKey, e.target.value))}>
            {Object.entries(TYPES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        )} />
        <Labelled title="Allowed values" render={(ids) => (
          <select {...ids} value={type === 'boolean' ? (fixed ? 'list' : 'any') : mode} onChange={(e) => onChange(setMode(item, valuesKey, e.target.value))}>
            <option value="any">{type === 'boolean' ? 'Yes and no' : 'Any'}</option>
            <option value="list">{type === 'boolean' ? 'Always the same' : 'Only those in a list'}</option>
            {isNumeric(type) && <option value="range">A range</option>}
          </select>
        )} />
        <Labelled title="Number of values" error={count === 'several' ? undefined : errors[`${path}.count`]} render={(ids) => (
          <select {...ids} value={count} onChange={(e) => set({
            '': { minCardinality: undefined, maxCardinality: undefined },
            one: { minCardinality: 1, maxCardinality: 1 },
            optional: { minCardinality: 0, maxCardinality: 1 },
            several: { minCardinality: item.minCardinality ?? 1, maxCardinality: Math.max(item.maxCardinality || 0, 2) },
          }[e.target.value])}>
            <option value="">Not set</option>
            {Object.entries(COUNTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        )} />
        {count === 'several' && (
          <Pair title="At least and at most" error={errors[`${path}.count`]} names={['Lowest number of values', 'Highest number of values']}
            values={[item.minCardinality, item.maxCardinality]} onChange={([minCardinality, maxCardinality]) => set({ minCardinality, maxCardinality })} />
        )}
        {type === 'string' && (
          <Labelled title="Pattern" help="A regular expression that the value has to match" error={errors[`${path}.regex`]} render={(ids) => <input type="text" className="code" {...ids} {...text('regex')} />} />
        )}
        {isNumeric(type) && (mode !== 'any' || options.length > 0) && (
          <Labelled title="Unit" help="Such as GB or Mbps" render={(ids) => <input type="text" {...ids} value={unit ?? ''} onChange={(e) => onChange(setUnit(item, valuesKey, e.target.value))} />} />
        )}
        {mode === 'range' && (
          <>
            <Pair title="Lowest and highest value" error={errors[`${path}.range`]} names={['Lowest value', 'Highest value']}
              values={[ranges[0].valueFrom, ranges[0].valueTo]} onChange={([valueFrom, valueTo]) => onChange(setRange(item, valuesKey, { valueFrom, valueTo }))} />
            <Labelled title="Ends that are allowed" render={(ids) => (
              <select {...ids} value={Object.keys(INTERVALS).find((key) => key.toLowerCase() === String(ranges[0].rangeInterval).toLowerCase()) || 'closed'}
                onChange={(e) => onChange(setRange(item, valuesKey, { rangeInterval: e.target.value }))}>
                {Object.entries(INTERVALS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            )} />
          </>
        )}
      </div>
      {mode === 'list' && type !== 'boolean' && (
        <fieldset className="field allowed">
          <legend>Values in the list</legend>
          {options.map(({ value, index }, i) => {
            const error = errors[`${path}.values.${index}`];
            return (
              <div key={index}>
                <div className="allowed-value">
                  <TypedInput ids={{ 'aria-label': `Value ${i + 1}`, 'aria-invalid': error ? true : undefined }} type={type} unit={unit} value={value}
                    onChange={(next) => onChange(setValue(item, valuesKey, index, next))} />
                  <button type="button" className="quiet" disabled={options.length === 1} aria-label={`Remove value ${i + 1}`} onClick={() => onChange(removeValue(item, valuesKey, index))}>Remove</button>
                </div>
                {error && <p className="error">{error}</p>}
              </div>
            );
          })}
          <button type="button" className="quiet" onClick={() => onChange(addValue(item, valuesKey))}>Add value</button>
          <label className="check"><input type="checkbox" checked={item.extensible === true} onChange={(e) => set({ extensible: e.target.checked })} />Other values can be added for a service</label>
        </fieldset>
      )}
      <details>
        <summary>More settings</summary>
        <div className="inline"><SchemaFields spec={spec} schema={others} value={item} onChange={onChange} errors={errors} nested path={path} /></div>
      </details>
    </>
  );
}

function Pair({ title, names, values, onChange, error }) {
  return (
    <fieldset className="field">
      <legend>{title}</legend>
      <div className="pair">
        {names.map((name, i) => (
          <NumberInput key={name} aria-label={name} aria-invalid={error ? true : undefined} step={1} value={values[i]}
            onChange={(next) => onChange(values.map((old, j) => (j === i ? next : old)))} />
        ))}
      </div>
      {error && <p className="error">{error}</p>}
    </fieldset>
  );
}
