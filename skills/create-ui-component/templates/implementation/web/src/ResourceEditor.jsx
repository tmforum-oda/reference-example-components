import { useRef, useState } from 'react';
import { load, reload, specOf, useList, useLists, useSpec } from './api.js';
import { CustomerField } from './CustomerField.jsx';
import { isForCustomer, validateCustomer } from './customer.js';
import { SchemaFields } from './fields.jsx';
import { newItem, validateItems } from './orderItems.js';
import { finder } from './OrderItems.jsx';
import { ORDERING, ORDERING_TYPES, RESOURCES, label, titleOf } from './resources.js';
import { navigate, paths } from './router.js';
import { addTypes, bodySchema, buildPatch, fixedFields, prune, validate, withRequired, withUpdateTime } from './schema.js';
import { Empty, Heading, Loading, Problem } from './ui.jsx';
import { focusFirstError, useSave } from './useSave.js';

export default function ResourceEditor({ type, id, onDone }) {
  const { one, operations } = RESOURCES[type];
  const spec = useSpec(type);
  const list = useList(type);

  if (id && !operations.includes('PATCH')) return <Empty title={`A ${one} cannot be edited`}><p><a href={paths.item(type, id)}>Back to the {one}</a></p></Empty>;
  if (spec.error) {
    return <Problem title="The form could not be loaded" error={spec.error} onRetry={() => load(specOf(type))} />;
  }
  const original = id && list.data?.find((entry) => entry.id === id);
  if (!spec.data || (id && !original && list.status === 'loading')) return <Loading />;
  if (id && !original) {
    if (list.error) return <Problem title={`This ${one} could not be loaded`} error={list.error} onRetry={() => reload(type)} />;
    return <Empty title={`This ${one} no longer exists`}><p><a href={paths.list(type)}>See all {RESOURCES[type].many.toLowerCase()}</a></p></Empty>;
  }
  const { path } = RESOURCES[type];
  if (!bodySchema(spec.data, path, id ? 'PATCH' : 'POST')) {
    return <Empty title="There is no form for this"><p>The description of the API does not say what a {one} holds.</p></Empty>;
  }
  return <Form {...{ type, id, onDone, original }} spec={spec.data} />;
}

function Form({ type, id, spec, original: loaded, onDone }) {
  const { path, one } = RESOURCES[type];
  const createSchema = bodySchema(spec, path, 'POST');
  const updateSchema = bodySchema(spec, path, 'PATCH');
  // Keep comparing with what was on screen when editing began, even if the list refreshes.
  const lists = useLists(ORDERING_TYPES);
  const ordering = ORDERING && RESOURCES[type].definition === 'ProductOrder' && lists[ORDERING.offering].data?.length > 0;
  const [original] = useState(loaded || (ORDERING && RESOURCES[type].definition === 'ProductOrder' ? { productOrderItem: [newItem([])] } : {}));
  const [value, setValue] = useState(original);
  const [submitted, setSubmitted] = useState(false);
  const form = useRef(null);
  const done = (notice) => {
    if (ordering && ORDERING.product) reload(ORDERING.product); // the order can have added products
    onDone(notice);
  };
  const { busy, failure, save } = useSave({ type, id, dirty: value !== original, onDone: done });

  const updateOnly = updateSchema && { ...updateSchema, required: (createSchema || updateSchema).required?.filter((name) => updateSchema.properties?.[name]) };
  const schema = id ? updateOnly : createSchema;
  const fixed = id && createSchema ? fixedFields(spec, createSchema, updateSchema) : [];

  const change = id ? buildPatch(spec, schema, original, value) : { patch: prune(value), errors: {} };
  const found = { ...change.errors, ...validate(spec, schema, value, { original }) };
  const forCustomer = isForCustomer(type) && schema.properties?.relatedParty;
  // The form shows the customer in place of the related parties. The owner is not for the user to choose.
  const shown = forCustomer ? { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).filter(([name]) => name !== 'relatedParty')) } : schema;
  if (forCustomer) {
    for (const at of Object.keys(found)) if (at.split('.')[0] === 'relatedParty') delete found[at];
    Object.assign(found, validateCustomer(value, id && original));
  }
  if (ordering) {
    for (const [at, message] of Object.entries(validateItems(value.productOrderItem || [], finder(lists), id && original.productOrderItem))) found[`productOrderItem.${at}`] = message;
  }
  const errors = submitted ? found : {};

  function submit(event) {
    event.preventDefault();
    setSubmitted(true);
    let body = change.patch;
    if (Object.keys(found).length) return focusFirstError(form.current);
    if (id && !Object.keys(body).length) return navigate(paths.item(type, id));
    if (id) body = withRequired(updateSchema, original, body);
    return save(addTypes(spec, spec.bodies[id ? `patch /${path}/{id}` : `post /${path}`], withUpdateTime(schema, body)), titleOf(type, value));
  }

  return (
    <form ref={form} onSubmit={submit} noValidate>
      <Heading type={type} title={id ? `Edit ${titleOf(type, original)}` : `Create ${one}`} />
      <div className="fields">
        {forCustomer && <CustomerField type={type} value={value} onChange={setValue} errors={errors} />}
        <SchemaFields spec={spec} schema={shown} value={value} onChange={setValue} errors={errors} self={id} type={type} />
        {fixed.length > 0 && <p className="help">The API does not allow these to change after creation: {fixed.map((f) => label(f).toLowerCase()).join(', ')}.</p>}
      </div>
      {failure && <Problem {...failure} />}
      <div className="actions sticky">
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : id ? 'Save changes' : `Create ${one}`}</button>
        <a className="button" href={id ? paths.item(type, id) : paths.list(type)}>Cancel</a>
      </div>
    </form>
  );
}
