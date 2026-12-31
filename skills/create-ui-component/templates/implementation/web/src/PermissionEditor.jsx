import { useId, useRef, useState } from 'react';
import { AboutLink } from './About.jsx';
import { reload, useList, useLists } from './api.js';
import { Labelled } from './fields.jsx';
import {
  ALL_ORGANIZATIONS, GRID, LEVELS, ORGANIZATION_LIMIT, OWNED, characteristicValues, needsOrganizations, ownersOf, setLevel, toForm, toPatch, toPayload,
  validateForm, withValues,
} from './permissions.js';
import { navigate, paths } from './router.js';
import { Empty, Heading, Loading, Problem } from './ui.jsx';
import { focusFirstError, useSave } from './useSave.js';

export default function PermissionEditor({ type, id, onDone }) {
  const list = useList(type);
  const original = id && list.data?.find((entry) => entry.id === id);
  if (id && !original) {
    if (list.status === 'loading') return <Loading />;
    if (list.error) return <Problem title="This permission set could not be loaded" error={list.error} onRetry={() => reload(type)} />;
    return <Empty title="This permission set no longer exists"><p><a href={paths.list(type)}>See all permission sets</a></p></Empty>;
  }
  return <Form {...{ type, id, original, onDone }} />;
}

function Form({ type, id, original: loaded, onDone }) {
  const [original] = useState(loaded);
  const [initial] = useState(() => toForm(original));
  const [form, setForm] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const errors = submitted ? validateForm(form) : {};
  const element = useRef(null);
  const { busy, failure, save, saveAsNew } = useSave({ type, id, dirty: form !== initial, onDone });
  const set = (name) => (e) => setForm({ ...form, [name]: e.target.value });

  function submit(event) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(validateForm(form)).length) return focusFirstError(element.current);
    const name = form.name.trim();
    if (!id) return save(toPayload(form), name);
    const patch = toPatch(form, original);
    return Object.keys(patch).length > 1 ? save(patch, name) : navigate(paths.item(type, id));
  }

  // Version 1.0.0 of the permissions API refuses every change to a stored permission list,
  // because its schema cannot tell a permission from a reference to one.
  const refusesPermissions = id && failure?.error.status === 400 && /oneOf/.test(failure.error.message);
  const renamed = form.name.trim() !== original?.name;

  return (
    <form ref={element} onSubmit={submit} noValidate>
      <Heading type={type} title={id ? `Edit ${original.name}` : 'Create permission set'} />
      <div className="fields">
        <Labelled title="Name" required error={errors.name} render={(ids) => <input type="text" {...ids} value={form.name} onChange={set('name')} />} />
        <Labelled title="Role" help="The role name that users carry. Leave it blank to use the set’s name."
          render={(ids) => <input type="text" {...ids} value={form.involvementRole} placeholder={form.name} onChange={set('involvementRole')} />} />
        <Labelled title="Description" render={(ids) => <textarea rows={2} {...ids} value={form.description} onChange={set('description')} />} />

        <fieldset className="group" aria-label="Access to resources">
          <legend>Access to resources<AboutLink topic="permissionSpecificationSet" /></legend>
          {errors.permissions && <p className="error">{errors.permissions}</p>}
          <table className="grid">
            <thead><tr><th scope="col">Resource</th>{LEVELS.map((l) => <th scope="col" key={l.title}>{l.title}</th>)}</tr></thead>
            <tbody>
              {GRID.map((row) => (
                <tr key={row.function}>
                  <th scope="row">{row.title}</th>
                  {LEVELS.map((level) => (
                    <td key={level.title}>
                      <label>
                        <input type="radio" name={row.function} aria-label={`${row.title}: ${level.title}`}
                          checked={(form.grid[row.function]?.action || '') === level.value}
                          onChange={() => setForm(setLevel(form, row.function, level.value))} />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </fieldset>

        {needsOrganizations(form) && (
          <OrganizationChoice title="Organizations whose data the role covers" values={form.organizations} error={errors.organizations}
            onChange={(organizations) => setForm({ ...form, organizations })} />
        )}

        <OtherPermissions list={form.others} errors={errors} onChange={(others) => setForm({ ...form, others })} />
        <p className="help">These permissions only have an effect if the component checks them. See Help.</p>
      </div>
      {failure && !refusesPermissions && <Problem {...failure} />}
      {refusesPermissions && (
        <Problem title="The permissions were not changed" error={failure.error}>
          <p>This version of the component cannot change the permissions inside a stored set. You can save this form as a new set under a different name, give people the new role, and then delete the old set.</p>
          <button type="button" disabled={busy || !renamed} onClick={() => saveAsNew(toPayload(form, original), form.name.trim())}>Save as a new set</button>
          {!renamed && <p>Change the name first.</p>}
        </Problem>
      )}
      <div className="actions sticky">
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : id ? 'Save changes' : 'Create permission set'}</button>
        <a className="button" href={id ? paths.item(type, id) : paths.list(type)}>Cancel</a>
      </div>
    </form>
  );
}

function OtherPermissions({ list, errors, onChange }) {
  const set = (i, changes) => onChange(list.map((old, j) => (j === i ? { ...old, ...changes } : old)));
  return (
    <fieldset className="group">
      <legend>Other permissions</legend>
      <p className="help">For a function that is not in the table, or one with its own limits.</p>
      {list.map((permission, i) => (
        // eslint-disable-next-line react/no-array-index-key -- entries have no identity of their own
        <div className="entry" key={i}>
          <div className="entry-body">
            {permission['@type'] === 'PermissionSpecificationRef' ? <p>Refers to permission {permission.name || permission.id}</p> : (
              <>
                <div className="inline">
                  <Labelled title="Function" required error={errors[`others.${i}.function`]} render={(ids) => (
                    <><input type="text" list="functions" {...ids} value={permission.function || ''} onChange={(e) => set(i, { function: e.target.value })} />
                      <datalist id="functions">{GRID.map((g) => <option key={g.function} value={g.function} />)}</datalist></>)} />
                  <Labelled title="Action" required error={errors[`others.${i}.action`]} render={(ids) => (
                    <><input type="text" list="actions" {...ids} value={permission.action || ''} onChange={(e) => set(i, { action: e.target.value })} />
                      <datalist id="actions"><option value="Read" /><option value="ReadWrite" /><option value="all" /></datalist></>)} />
                </div>
                <Limits list={permission.specificationCharacteristic || []} errors={errors} path={`others.${i}`}
                  onChange={(specificationCharacteristic) => set(i, { specificationCharacteristic })} />
              </>
            )}
          </div>
          <button type="button" className="quiet" aria-label={`Remove other permission ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" className="quiet" onClick={() => onChange([...list, { '@type': 'PermissionSpecification', function: '', action: '' }])}>Add permission</button>
    </fieldset>
  );
}

/**
 * All organizations, or some of them picked by name. "values" is null until one is chosen. Ids
 * that own nothing stay visible, so that saving does not drop them unseen.
 */
function OrganizationChoice({ title, values, error, onChange }) {
  const lists = Object.values(useLists(OWNED));
  const loadError = lists.find(({ error: found }) => found && !found.noPermission)?.error;
  const loading = lists.some((list) => !list.data && !list.error);
  const group = useId();
  const [other, setOther] = useState('');
  const all = values?.includes(ALL_ORGANIZATIONS) || false;
  // Keep "only these" selected while nothing is ticked yet.
  const [picking, setPicking] = useState(Boolean(values) && !all);
  const chosen = all ? [] : values || [];
  const owners = ownersOf(lists.flatMap((list) => list.data || []));
  const unknown = owners.length || !loading ? chosen.filter((id) => !owners.some((o) => o.id === id)) : [];
  const rows = [
    ...owners.map((o) => ({ id: o.id, title: `${o.name} (owns ${o.count})` })),
    ...unknown.map((id) => ({ id, title: `${id} (owns nothing yet)` })),
  ];
  function addOther() {
    const id = other.trim();
    if (id && !chosen.includes(id)) onChange([...chosen, id]);
    setOther('');
  }
  return (
    <fieldset className="group choices" aria-label={title}>
      <legend>{title}<AboutLink topic="ownership" /></legend>
      {error && <p className="error">{error}</p>}
      <label><input type="radio" name={group} checked={all} onChange={() => { setPicking(false); onChange([ALL_ORGANIZATIONS]); }} />All organizations, including ones added later</label>
      <label><input type="radio" name={group} checked={picking && !all} onChange={() => { setPicking(true); onChange([]); }} />Only these organizations</label>
      {picking && !all && (
        <div className="sublist">
          <p className="help">An organization is listed when a resource names it as a related party with the role Owner and the referred type Organization.</p>
          {loading && <p className="help">Loading…</p>}
          {loadError && <p className="error">Some resources could not be loaded: {loadError.message}</p>}
          {!loading && !rows.length && <p className="help">Nothing names its owner yet.</p>}
          {rows.map((row) => (
            <label key={row.id}>
              <input type="checkbox" checked={chosen.includes(row.id)}
                onChange={(e) => onChange(e.target.checked ? [...chosen, row.id] : chosen.filter((v) => v !== row.id))} />
              {row.title}
            </label>
          ))}
          <div className="inline">
            <Labelled title="Another organization’s ID" render={(ids) => <input type="text" {...ids} value={other} onChange={(e) => setOther(e.target.value)} />} />
            <button type="button" className="quiet" disabled={!other.trim()} onClick={addOther}>Add organization</button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

function Limits({ list, errors, path, onChange }) {
  const set = (i, next) => onChange(list.map((old, j) => (j === i ? next : old)));
  return (
    <>
      {list.map((characteristic, i) => {
        const values = characteristicValues(characteristic);
        const editable = values.every((value) => typeof value === 'string');
        return (
          // eslint-disable-next-line react/no-array-index-key -- entries have no identity of their own
          <div className="limit" key={i}>
            <Labelled title="Limit by" required error={errors[`${path}.${i}.name`]} render={(ids) => (
              <input type="text" {...ids} placeholder="region" value={characteristic.name || ''} onChange={(e) => set(i, { ...characteristic, name: e.target.value })} />)} />
            {characteristic.name === ORGANIZATION_LIMIT ? <OrganizationChoice title="Organizations whose data this permission covers" values={values.length ? values : null} onChange={(next) => set(i, withValues(characteristic, next))} /> : <Labelled title="Allowed values, one per line" render={(ids) => (
              editable ? <textarea rows={2} {...ids} value={values.join('\n')} onChange={(e) => set(i, withValues(characteristic, e.target.value.split('\n')))} />
                : <output {...ids}>{values.map((v) => JSON.stringify(v)).join(', ')}</output>)} />}
            {errors[`${path}.${i}.values`] && <p className="error">{errors[`${path}.${i}.values`]}</p>}
            <button type="button" className="quiet" aria-label={`Remove limit ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>Remove limit</button>
          </div>
        );
      })}
      {!list.some((c) => c.name === ORGANIZATION_LIMIT) && (
        <button type="button" className="quiet" onClick={() => onChange([...list, withValues({ name: ORGANIZATION_LIMIT }, [])])}>Set the organizations it covers</button>
      )}
      <button type="button" className="quiet" onClick={() => onChange([...list, withValues({ name: '' }, [])])}>Limit to certain values</button>
    </>
  );
}
