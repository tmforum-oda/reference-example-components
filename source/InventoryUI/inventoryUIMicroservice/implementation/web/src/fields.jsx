import { useId, useState } from 'react';
import { AboutLink } from './About.jsx';
import { attributeTopic } from './aboutTopics.js';
import { useList } from './api.js';
import { isCharacteristic } from './characteristics.js';
import { CharacteristicsField } from './CharacteristicsEditor.jsx';
import { LIFECYCLE, RESOURCES, label, plainName, relationshipTarget, titleOf } from './resources.js';
import { fieldsOf, formatAny, parseAny } from './schema.js';

/** A labelled control. "render" receives the ids that tie the control to its label and messages. */
export function Labelled({ title, required, help, error, about, render }) {
  const id = useId();
  const describedBy = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <div className="field-title"><label htmlFor={id}>{title}{required && <span className="required"> (required)</span>}</label><AboutLink topic={about} /></div>
      {render({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {error && <p className="error" id={`${id}-error`}>{error}</p>}
      {help && <p className="help" id={`${id}-help`}>{help}</p>}
    </div>
  );
}

export function SchemaFields({ spec, schema, value = {}, onChange, errors, nested, path = '', self, type, definitionName }) {
  return fieldsOf(spec, schema, { nested }).map((field) => (
    <Field key={field.name} pointsTo={field.name === 'id' ? relationshipTarget(definitionName, spec.api) : undefined}
      onPick={(ref) => onChange({ ...value, href: undefined, name: undefined, id: undefined, ...ref })} spec={spec} field={field} self={self} type={type} errors={errors}
      path={path ? `${path}.${field.name}` : field.name}
      value={value[field.name]}
      onChange={(next) => onChange({ ...value, [field.name]: next })} />
  ));
}

function Field({ spec, field, value, onChange, errors, path, self, type, pointsTo, onPick }) {
  const title = label(field.name);
  const error = errors[path];
  // Nested fields can share a name with an attribute that means something else.
  const about = path === field.name ? attributeTopic(field.name, spec.api) : undefined;

  if (field.kind === 'object') {
    return (
      <fieldset className="group">
        <legend>{title}{field.required && <span className="required"> (required)</span>}</legend>
        {error && <p className="error">{error}</p>}
        <div className="inline">
          <SchemaFields spec={spec} schema={field.schema} value={value} onChange={onChange} errors={errors} nested path={path} definitionName={field.definitionName} />
        </div>
      </fieldset>
    );
  }
  if (field.kind === 'list' && isCharacteristic(plainName(field.item.definitionName))) return <CharacteristicsField {...{ spec, field, title, about, value, onChange, errors, path }} />;
  if (field.kind === 'list') return <ListField {...{ spec, field, title, about, value, onChange, errors, path, self, type }} />;

  // A category stores its parent as a plain id, so the schema cannot say what it points to.
  const parent = field.name === 'parentId' && field.kind === 'text' && !field.definitionName && path === 'parentId';
  return (
    <Labelled title={title} required={field.required} help={field.help} error={error} about={about} render={(ids) => (
      parent ? <RefPicker ids={ids} target={type} exclude={self} value={value && { id: value }} onChange={(ref) => onChange(ref?.id || '')} />
        : pointsTo ? <RefPicker ids={ids} target={pointsTo} schema={{ properties: { href: {}, name: {} } }} exclude={self} value={value && { id: value }} onChange={onPick} />
          : <Control ids={ids} field={field} value={value} onChange={onChange} />
    )} />
  );
}

function Control({ ids, field, value, onChange }) {
  const text = { ...ids, value: value ?? '', onChange: (e) => onChange(e.target.value) };
  switch (field.kind) {
    case 'longtext': return <textarea rows={3} {...text} />;
    case 'url': return <input type="url" {...text} />;
    case 'date': return <DateInput ids={ids} value={value} onChange={onChange} />;
    case 'number': return <input type="number" step={field.integer ? 1 : 'any'} {...ids} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
    case 'choice': return <select {...text}><option value="">Not set</option>{field.options.map((o) => <option key={o}>{o}</option>)}</select>;
    case 'boolean': return (
      <select {...ids} value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}>
        <option value="">Not set</option><option value="true">Yes</option><option value="false">No</option>
      </select>);
    case 'ref': return <RefPicker ids={ids} target={field.target} schema={field.schema} value={value} onChange={onChange} />;
    case 'any': return <AnyInput ids={ids} value={value} onChange={onChange} />;
    default: return field.name === 'lifecycleStatus' ? (
      <><input list="lifecycle" {...text} /><datalist id="lifecycle">{LIFECYCLE.map((s) => <option key={s} value={s} />)}</datalist></>
    ) : <input type="text" {...text} />;
  }
}

/** Shows an ISO date in the person's time zone and stores it as UTC, which the API needs. */
export function DateInput({ ids, value, onChange }) {
  const date = value ? new Date(value) : null;
  const local = date && !Number.isNaN(date.getTime())
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return <input type="datetime-local" {...ids} value={local} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : '')} />;
}

function AnyInput({ ids, value, onChange }) {
  const [text, setText] = useState(() => formatAny(value));
  return <input type="text" {...ids} value={text} onChange={(e) => { setText(e.target.value); onChange(parseAny(e.target.value)); }} />;
}

/** Picks an existing resource and stores the reference fields the schema allows. */
function RefPicker({ ids, target, schema, value, onChange, exclude, used = [] }) {
  const { data, status, error } = useList(target);
  const options = (data || []).filter((item) => item.id === value?.id || (item.id !== exclude && !used.includes(item.id)));
  const missing = value?.id && !options.some((item) => item.id === value.id);
  // A "RefOrValue" can hold the whole resource in place of a reference to it.
  const inside = value && !value.id && Object.values(value).some((entry) => entry !== undefined && entry !== '');
  const choose = (id) => {
    if (!id) return onChange(undefined);
    if (id === value?.id) return undefined;
    const item = data.find((entry) => entry.id === id);
    const allowed = schema?.properties || {};
    const ref = { id };
    for (const key of ['href', 'name', 'version']) if (allowed[key] && item[key]) ref[key] = item[key];
    if (allowed['@referredType']) ref['@referredType'] = RESOURCES[target].definition;
    return onChange(ref);
  };
  return (
    <>
      <select {...ids} value={value?.id || ''} onChange={(e) => choose(e.target.value)}>
        <option value="" disabled={Boolean(inside)} hidden={Boolean(inside)}>{status === 'loading' ? 'Loading…' : `Choose a ${RESOURCES[target].one}`}</option>
        {inside && <option value="">{value.name || `A ${RESOURCES[target].one}`} (defined here)</option>}
        {missing && <option value={value.id}>{value.name || value.id}{data ? ' (not found)' : ''}</option>}
        {options.map((item) => <option key={item.id} value={item.id}>{titleOf(target, item)}{item.version ? `, version ${item.version}` : ''}</option>)}
      </select>
      {error?.noPermission && <p className="help">You don’t have permission to see the {RESOURCES[target].many.toLowerCase()}.</p>}
      {error && !error.noPermission && <p className="error">The {RESOURCES[target].many.toLowerCase()} could not be loaded: {error.message}</p>}
      {data && !data.length && <p className="help">There are no {RESOURCES[target].many.toLowerCase()} yet.</p>}
    </>
  );
}

function ListField({ spec, field, title, about, value, onChange, errors, path, self, type }) {
  const items = Array.isArray(value) ? value : [];
  const { item } = field;
  const set = (i, next) => onChange(items.map((old, j) => (j === i ? next : old)));
  const blank = item.kind === 'object' || item.kind === 'ref' ? {} : undefined;
  const noun = item.kind === 'ref' ? RESOURCES[item.target].one : 'entry';
  return (
    <fieldset className="group" aria-label={title}>
      <legend>{title}{field.required && <span className="required"> (required)</span>}<AboutLink topic={about} /></legend>
      {field.help && <p className="help">{field.help}</p>}
      {errors[path] && <p className="error">{errors[path]}</p>}
      {items.map((entry, i) => (
        // eslint-disable-next-line react/no-array-index-key -- entries have no identity of their own
        <div className="entry" key={i}>
          <div className="entry-body">
            {item.kind === 'object' ? (
              <div className="inline"><SchemaFields spec={spec} schema={item.schema} value={entry} onChange={(next) => set(i, next)} errors={errors} nested path={`${path}.${i}`} definitionName={item.definitionName} self={self} type={type} /></div>
            ) : item.kind === 'ref' ? (
              <RefPicker ids={{ 'aria-label': `${title} ${i + 1}` }} target={item.target} schema={item.schema} value={entry} exclude={self}
                used={items.map((other) => other?.id)} onChange={(next) => set(i, next || {})} />
            ) : <Control ids={{ 'aria-label': `${title} ${i + 1}` }} field={{ ...item, name: field.name }} value={entry} onChange={(next) => set(i, next)} />}
            {item.kind !== 'object' && errors[`${path}.${i}`] && <p className="error">{errors[`${path}.${i}`]}</p>}
          </div>
          <button type="button" className="quiet" aria-label={`Remove ${title.toLowerCase()} ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" className="quiet" onClick={() => onChange([...items, blank])}>Add {noun}</button>
    </fieldset>
  );
}
