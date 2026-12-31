import { useState } from 'react';
import { AboutLink } from './About.jsx';
import { attributeTopic } from './aboutTopics.js';
import { reload, remove, useAccess, useList, useLists } from './api.js';
import { CHARACTERISTIC_LISTS, valuesKeyOf } from './characteristics.js';
import { CharacteristicTable, nameText, valueText } from './Characteristics.jsx';
import { findUses, isNamedReference } from './graph.js';
import { ALL_ORGANIZATIONS, ORGANIZATION_LIMIT, characteristicValues, ownersOf } from './permissions.js';
import { LINKABLE, RESOURCES, amountText, hasCharacteristics, isPermissionSet, label, titleOf } from './resources.js';
import { navigate, paths } from './router.js';
import { Dialog, Empty, Heading, Loading, Problem, ResourceLink, formatDate, looksLikeDate } from './ui.jsx';

const FIRST = ['description', 'involvementRole', 'lifecycleStatus', 'version'];
const LAST = ['lastUpdate', 'id', 'href', '@type', '@baseType', '@schemaLocation'];

const order = (key) => (FIRST.includes(key) ? FIRST.indexOf(key) - FIRST.length : LAST.includes(key) ? 1 + LAST.indexOf(key) : 0);

/** Finds the listed resource an embedded reference or parentId points to. */
function useResolver(lists) {
  const byId = new Map();
  for (const type of LINKABLE) for (const item of lists[type].data || []) byId.set(item.id, { type, item });
  return (id) => byId.get(id);
}

export default function ResourceView({ type, id, onDone }) {
  const { one, api, titleField } = RESOURCES[type];
  const list = useList(type);
  const lists = useLists(LINKABLE);
  const find = useResolver(lists);
  const { canEdit, canDelete } = useAccess();
  const [confirming, setConfirming] = useState(false);
  const item = list.data?.find((entry) => entry.id === id);

  if (!item) {
    if (list.status === 'loading' || list.status === 'refreshing') return <Loading />;
    if (list.error) return <Problem title={`This ${one} could not be loaded`} error={list.error} onRetry={() => reload(type)} />;
    return (
      <Empty title={`This ${one} no longer exists`}>
        <p>It may have been deleted. <a href={paths.list(type)}>See all {RESOURCES[type].many.toLowerCase()}</a></p>
      </Empty>
    );
  }

  const uses = findUses(Object.fromEntries(LINKABLE.map((t) => [t, lists[t].data])), type, id);
  const title = titleOf(type, item);
  const owners = ownersOf(LINKABLE.flatMap((each) => lists[each].data || []));
  const keys = Object.keys(item).filter((key) => key !== titleField).sort((a, b) => order(a) - order(b));

  return (
    <>
      <Heading type={type} title={title}>
        {canEdit(type) && <a className="button primary" href={paths.edit(type, id)}>Edit</a>}
        {canDelete(type) && <button type="button" onClick={() => setConfirming(true)}>Delete</button>}
      </Heading>
      <dl className="record">
        {keys.map((key) => (key === 'relatedParty' && item[key]?.length > 0 ? <Parties key={key} list={item[key]} {...{ api, owners, find }} /> : (
          <div key={key} className={LAST.includes(key) ? 'minor' : undefined}>
            <dt>{label(key)}<AboutLink topic={attributeTopic(key, api, typeof item[key] === 'string')} /></dt>
            <dd>
              {key === 'permissionSpecification' ? <Permissions list={item[key]} owners={owners} />
                : <Value name={key} value={item[key]} find={find} />}
            </dd>
          </div>
        )))}
      </dl>
      {uses.length > 0 && (
        <section className="uses">
          <h2>Used by<AboutLink topic="model" /></h2>
          <ul>{uses.map((use) => <li key={use.item.id}><ResourceLink {...use} /> <span>{RESOURCES[use.type].one}</span></li>)}</ul>
        </section>
      )}
      <details className="json"><summary>Show as JSON</summary><pre>{JSON.stringify(item, null, 2)}</pre></details>
      {confirming && <ConfirmDelete {...{ type, item, title, uses, onDone }} onClose={() => setConfirming(false)} />}
    </>
  );
}

/** The related parties, one row for each, with its role as the label: such as the customer and the owner of an order. */
function Parties({ list, api, owners, find }) {
  return list.map((related, i) => {
    const party = related.partyOrPartyRole || related;
    const name = party.name || owners.find(({ id }) => id === party.id)?.name;
    const { id, href, name: _, role, partyOrPartyRole, '@type': type, '@baseType': base, '@schemaLocation': location, '@referredType': kind, ...rest } = related;
    return (
      // eslint-disable-next-line react/no-array-index-key -- a party can have several roles
      <div key={i}>
        <dt>{role ? label(role) : 'Related party'}<AboutLink topic={attributeTopic('relatedParty', api)} /></dt>
        <dd>
          {name || party.id}{name && party.id && name !== party.id && <span className="party-id"> ({party.id})</span>}
          {Object.keys(rest).length > 0 && <Value value={rest} find={find} />}
        </dd>
      </div>
    );
  });
}

function Permissions({ list = [], owners }) {
  if (!list.length) return <span className="unset">Not set</span>;
  return (
    <table>
      <thead><tr><th scope="col">Function</th><th scope="col">Action</th><th scope="col">Limits</th></tr></thead>
      <tbody>
        {list.map((permission, i) => (
          <tr key={i}>
            <td>{permission.function || permission.name || permission.id}</td>
            <td>{permission.action}</td>
            <td>{(permission.specificationCharacteristic || []).map((limit) => <Limit key={limit.name} limit={limit} owners={owners} />)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Limit({ limit, owners }) {
  const values = characteristicValues(limit);
  if (limit.name !== ORGANIZATION_LIMIT) return <div>{label(limit.name)}: {values.map(String).join(', ')}</div>;
  if (values.includes(ALL_ORGANIZATIONS)) return <div>All organizations</div>;
  return values.map((id) => <div key={id}>Only {owners.find((owner) => owner.id === id)?.name || `${id} (owns nothing yet)`}</div>);
}

function Value({ name, value, find }) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return <span className="unset">Not set</span>;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (looksLikeDate(value)) return <time dateTime={value}>{formatDate(value)}</time>;
  if (name === 'parentId' && find(value)) return <ResourceLink {...find(value)} />;
  if (amountText(value)) return amountText(value);
  const characteristics = CHARACTERISTIC_LISTS[name] || (hasCharacteristics(name) && 'CharacteristicSpecification');
  if (Array.isArray(value) && characteristics) {
    return <CharacteristicTable list={value} valuesKey={valuesKeyOf(characteristics)} renderRest={(rest) => <Value value={rest} find={find} />} />;
  }
  if (Array.isArray(value) && value.every(isCharacteristicValue)) return <ValueTable list={value} find={find} />;
  if (Array.isArray(value)) {
    return <ul className="values">{value.map((entry, i) => <li key={i}><Value name={name} value={entry} find={find} /></li>)}</ul>;
  }
  if (typeof value === 'object') {
    const target = value.id && find(value.id);
    const named = target ? <ResourceLink {...target} /> : isNamedReference(name, value) && value.name;
    const hidden = ['@type', '@baseType', '@schemaLocation', ...(named ? ['id', 'href', 'name', 'version', '@referredType'] : [])];
    const entries = Object.entries(value).filter(([key]) => !hidden.includes(key));
    if (named && !entries.length) return named;
    if (!entries.length) return <span className="unset">Not set</span>;
    return (
      <dl className="nested">
        {named && <div><dd>{named}</dd></div>}
        {entries.map(([key, entry]) => <div key={key}><dt>{label(key)}</dt><dd><Value name={key} value={entry} find={find} /></dd></div>)}
      </dl>
    );
  }
  return String(value);
}

const VALUE_PARTS = ['id', 'name', 'value', 'valueType', '@type', '@baseType', '@schemaLocation'];
/** A characteristic of something that exists, such as a product: a name and its value. */
const isCharacteristicValue = (entry) => entry?.name && 'value' in entry;

function ValueTable({ list, find }) {
  return (
    <table className="characteristics">
      <thead><tr><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
      <tbody>
        {list.map((entry, i) => {
          const rest = Object.fromEntries(Object.entries(entry).filter(([key, value]) => !VALUE_PARTS.includes(key) && value?.length !== 0));
          return (
            // eslint-disable-next-line react/no-array-index-key -- names can repeat
            <tr key={i}>
              <th scope="row" title={entry.name}>{nameText(entry.name)}</th>
              <td>
                {entry.value !== null && typeof entry.value === 'object' ? <Value value={entry.value} find={find} /> : valueText(entry.value)}
                {Object.keys(rest).length > 0 && <Value value={rest} find={find} />}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function ConfirmDelete({ type, item, title, uses, onDone, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { one } = RESOURCES[type];

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await remove(type, item.id);
      await reload(type);
      onDone(`Deleted ${title}`);
      navigate(paths.list(type));
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Delete this ${one}?`} onClose={onClose}>
      <p><strong>{title}</strong> will be removed. This cannot be undone.</p>
      {uses.length > 0 && (
        <>
          <p>These resources refer to it and will be left with a broken link:</p>
          <ul>{uses.map((use) => <li key={use.item.id}>{titleOf(use.type, use.item)} ({RESOURCES[use.type].one})</li>)}</ul>
        </>
      )}
      {isPermissionSet(type) && (
        <p className="warning">The ODA Canvas also removes the matching role from its identity system. People who hold the role would need to be given one again.</p>
      )}
      {isPermissionSet(type) && (item.involvementRole === 'canvasRole' || item.name === 'canvasRole') && (
        <p className="warning">The ODA Canvas uses this role to manage the component. Deleting it can stop the Canvas from setting up roles.</p>
      )}
      {error && <Problem title={`The ${one} was not deleted`} error={error} />}
      <div className="actions">
        <button type="button" className="danger" onClick={confirm} disabled={busy}>{busy ? 'Deleting…' : `Delete ${one}`}</button>
        <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </Dialog>
  );
}
