import { useState } from 'react';
import { AboutLink } from './About.jsx';
import { useAccess, useLists } from './api.js';
import { nameText, valueText } from './Characteristics.jsx';
import { Control, Labelled, SchemaFields } from './fields.jsx';
import { choiceOf, choose, missingParts, newItem, optionsOf, rangeOf, withAction, withOffering, withParts, withProduct, withoutItem } from './orderItems.js';
import { ORDERING, ORDERING_TYPES, amountText, titleOf } from './resources.js';
import { Loading } from './ui.jsx';

const ACTIONS = { add: 'Add a new product', modify: 'Change a product', delete: 'End a product', noChange: 'Leave a product as it is' };
// What the item's own controls set. Everything else is under "More fields".
const HANDLED = ['id', 'action', 'quantity', 'productOffering', 'product'];

/** Gives an offering and its specification by the id of the offering. */
export const finder = (lists) => (id) => {
  const byId = (type, wanted) => (wanted ? lists[type].data?.find((each) => each.id === wanted) : undefined);
  const offering = byId(ORDERING.offering, id);
  return { offering, specification: byId(ORDERING.specification, offering?.productSpecification?.id) };
};

/** The items of a product order, with the choices that the catalog gives. "children" is the plain list, for when there is no catalog. */
export function OrderItems({ spec, field, title, about, value, onChange, errors, path, editing, children }) {
  const lists = useLists(ORDERING_TYPES);
  const { canRead } = useAccess();
  const { data, status } = lists[ORDERING.offering];
  if (!data && status === 'loading') return <Loading />;
  if (!canRead(ORDERING.offering) || !data?.length) {
    return <><p className="help">There are no product offerings to choose from, so enter the item by hand.</p>{children}</>;
  }

  const items = Array.isArray(value) ? value : [];
  const find = finder(lists);
  const set = (i, next) => onChange(items.map((old, j) => (j === i ? next : old)));
  return (
    <fieldset className="group" aria-label={title}>
      <legend>{title}{field.required && <span className="required"> (required)</span>}<AboutLink topic={about} /></legend>
      {editing && <p className="help">Products that this order already added to the inventory do not change with it.</p>}
      {errors[path] && <p className="error">{errors[path]}</p>}
      {items.map((item, i) => (
        // eslint-disable-next-line react/no-array-index-key -- the id can be missing in an order from another system
        <Item key={item.id || i} {...{ spec, item, lists, find, errors }} schema={field.item.schema} definitionName={field.item.definitionName} path={`${path}.${i}`}
          onChange={(next) => set(i, next)} onRemove={() => onChange(withoutItem(items, i))}
          parts={missingParts(items, item, find(item.productOffering?.id).offering)} onParts={() => onChange(withParts(items, i, find))} />
      ))}
      <button type="button" className="quiet" onClick={() => onChange([...items, newItem(items)])}>Add item</button>
    </fieldset>
  );
}

function Item({ spec, schema, definitionName, item, lists, find, onChange, onRemove, errors, path, parts, onParts }) {
  const products = (ORDERING.product && lists[ORDERING.product].data) || [];
  const { offering, specification } = find(item.productOffering?.id);
  const adds = item.action === 'add';
  const options = adds || (item.action === 'modify' && item.product?.id) ? optionsOf(offering, specification) : [];
  const rest = { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !HANDLED.includes(name))) };
  const name = `Item ${item.id || ''}`.trim();

  return (
    <div className="entry" role="group" aria-label={name}>
      <div className="entry-body">
        <div className="inline">
          <Labelled title={`${name}: action`} required error={errors[`${path}.action`]} render={(ids) => (
            <select {...ids} value={item.action || ''} onChange={(e) => onChange(withAction(item, e.target.value, products))}>
              {!item.action && <option value="">Not set</option>}
              {Object.entries(ACTIONS).map(([action, text]) => <option key={action} value={action}>{text}</option>)}
            </select>
          )} />
          <Labelled title="Quantity" error={errors[`${path}.quantity`]} render={(ids) => <Control ids={{ ...ids, min: 1 }} field={{ kind: 'number', integer: true }} value={item.quantity} onChange={(quantity) => onChange({ ...item, quantity })} />} />
        </div>
        {adds ? (
          <Labelled title="Offering" required error={errors[`${path}.offering`]} help={offering && <About offering={offering} prices={(ORDERING.price && lists[ORDERING.price].data) || []} />} render={(ids) => (
            <Choice ids={ids} type={ORDERING.offering} list={lists[ORDERING.offering].data} value={item.productOffering}
              onChange={(id) => { const found = find(id); onChange(withOffering(item, found.offering, found.specification)); }} />
          )} />
        ) : (
          <Labelled title="Product" required error={errors[`${path}.product`]} help={offering && `Offering: ${offering.name}`} render={(ids) => (
            <Choice ids={ids} type={ORDERING.product} list={products} value={item.product} onChange={(id) => onChange(withProduct(item, products.find((each) => each.id === id)))} />
          )} />
        )}
        {options.length > 0 && (
          <div className="inline">
            {options.map((option) => <Option key={option.name} option={option} value={choiceOf(item, option.name)} error={errors[`${path}.option.${option.name}`]} onChange={(next) => onChange(choose(item, option, next))} />)}
          </div>
        )}
        {adds && parts.length > 0 && (
          <p className="help">This is a bundle of {parts.map((part) => part.name || part.id).join(' and ')}, and each part has options of its own.{' '}
            <button type="button" className="quiet" onClick={onParts}>Add an item for each part</button></p>
        )}
        <MoreFields open={Object.keys(errors).some((at) => at.startsWith(`${path}.`) && Object.hasOwn(rest.properties, at.slice(path.length + 1).split('.')[0]))}>
          <SchemaFields spec={spec} schema={rest} value={item} onChange={onChange} errors={errors} nested path={path} definitionName={definitionName} />
        </MoreFields>
      </div>
      <button type="button" className="quiet" aria-label={`Remove ${name.toLowerCase()}`} onClick={onRemove}>Remove</button>
    </div>
  );
}

function MoreFields({ open: needed, children }) {
  const [open, setOpen] = useState(false);
  return <details className="group" open={open || needed} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>More fields</summary><div className="inline">{children}</div></details>;
}

function Choice({ ids, type, list, value, onChange }) {
  const missing = value?.id && !list.some(({ id }) => id === value.id);
  const names = list.map((item) => titleOf(type, item));
  return (
    <select {...ids} value={value?.id || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{list.length ? 'Choose one' : 'There are none'}</option>
      {missing && <option value={value.id}>{value.name || value.id} (not found)</option>}
      {list.map((item, i) => <option key={item.id} value={item.id}>{names[i]}{names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? ` (${item.id})` : ''}</option>)}
    </select>
  );
}

/** What an offering is, what it costs and for how long, as one line of text. */
function About({ offering, prices }) {
  const costs = (offering.productOfferingPrice || []).map(({ id }) => prices.find((price) => price.id === id)).filter((price) => amountText(price?.price))
    .map((price) => `${price.name}: ${amountText(price.price)}`);
  const terms = (offering.productOfferingTerm || []).map(({ name }) => name);
  return [offering.description, ...costs, ...terms].filter(Boolean).join('. ');
}

/** One thing to choose. The control depends on what the catalog allows. */
function Option({ option, value, onChange, error }) {
  const title = nameText(option.name);
  const { type, mode, options, many, unit } = option;
  if (option.fixed) {
    return <div className="field"><div className="field-title"><span className="as-label">{title}</span></div><p>{valueText(option.initial, unit)}</p>{option.description && <p className="help">{option.description}</p>}</div>;
  }
  if (many && mode === 'list') {
    const chosen = [].concat(value ?? []);
    return (
      <fieldset className="field checks">
        <legend>{title}{option.required && <span className="required"> (required)</span>}</legend>
        {options.map((each) => (
          <label key={each.index}>
            <input type="checkbox" checked={chosen.includes(each.value)} onChange={(e) => onChange(e.target.checked ? [...chosen, each.value] : chosen.filter((old) => old !== each.value))} />
            {valueText(each.value, each.unit)}
          </label>
        ))}
        {error && <p className="error">{error}</p>}
      </fieldset>
    );
  }
  const range = mode === 'range' && rangeOf(option);
  const help = [option.description, range && `A number ${range}${unit ? ` ${unit}` : ''}`].filter(Boolean).join('. ');
  // A stored value can be one that the catalog no longer has.
  const choices = mode === 'list' ? options : type === 'boolean' ? [{ value: true }, { value: false }] : undefined;
  return (
    <Labelled title={unit && !choices ? `${title}, ${unit}` : title} required={option.required} help={help} error={error} render={(ids) => {
      if (choices) {
        const at = choices.findIndex((each) => each.value === value);
        return (
          <select {...ids} value={at === -1 ? (value === undefined ? '' : 'other') : at} onChange={(e) => onChange(choices[e.target.value]?.value)}>
            <option value="">{option.required ? 'Choose one' : 'Not set'}</option>
            {at === -1 && value !== undefined && <option value="other">{valueText(value)} (not in the catalog)</option>}
            {choices.map((each, i) => <option key={String(each.value)} value={i}>{valueText(each.value, each.unit)}</option>)}
          </select>
        );
      }
      if (type === 'date') return <input type="date" {...ids} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      const kind = { integer: 'number', number: 'number', dateTime: 'date', string: 'text' }[type] || 'any';
      return <Control ids={kind === 'number' ? { ...ids, min: option.from, max: option.to } : ids} field={{ kind, integer: type === 'integer', name: option.name }} value={value} onChange={onChange} />;
    }} />
  );
}
