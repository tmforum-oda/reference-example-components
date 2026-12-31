import { useState } from 'react';
import { AboutLink } from './About.jsx';
import { reload, useAccess, useList } from './api.js';
import { customerOf } from './customer.js';
import { RESOURCES, amountText, label, titleOf } from './resources.js';
import { paths } from './router.js';
import { Loading, Problem, formatDate, looksLikeDate } from './ui.jsx';

const PAGE = 100;
const STATUS = ['lifecycleStatus', 'status', 'state'];

function summary(value) {
  if (value === undefined || value === null || value === '') return '';
  if (Array.isArray(value)) return (value.length === 1 && summary(value[0])) || String(value.length);
  if (typeof value === 'object') return value.name || amountText(value) || value.id || '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return looksLikeDate(value) ? formatDate(value) : String(value);
}

/** What a column shows. The customer is not an attribute of its own, but one of the related parties. */
const cell = (item, column) => (column === 'customer' ? customerOf(item) : item[column]);

export default function ResourceList({ type }) {
  const { one, many, about, columns, titleField } = RESOURCES[type];
  const { status, data, error } = useList(type);
  const { canCreate } = useAccess();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ column: titleField, down: false });
  const [shown, setShown] = useState(PAGE);

  const needle = search.trim().toLowerCase();
  const direction = sort.down ? -1 : 1;
  const key = (item) => (looksLikeDate(item[sort.column]) ? item[sort.column] : summary(cell(item, sort.column)));
  const rows = (data || [])
    .filter((item) => !needle || JSON.stringify([...columns.map((c) => summary(cell(item, c))), item.description, item.id]).toLowerCase().includes(needle))
    .sort((a, b) => direction * key(a).localeCompare(key(b), undefined, { numeric: true, sensitivity: 'base' }));

  return (
    <>
      <header className="heading">
        <div><div className="titled"><h1 tabIndex={-1}>{many}</h1><AboutLink topic={type} /></div><p>{about}</p></div>
        {canCreate(type) && <div className="actions"><a className="button primary" href={paths.create(type)}>Create {one}</a></div>}
      </header>
      {error && <Problem title={`${many} could not be loaded`} error={error} onRetry={() => reload(type)} />}
      {status === 'loading' && <Loading />}
      {data && (
        <>
          <div className="toolbar">
            <input type="search" aria-label={`Search ${many.toLowerCase()}`} placeholder="Search" value={search}
              onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} />
            <span role="status">{needle ? `${rows.length} of ${data.length}` : `${data.length} in total`}</span>
            <button type="button" onClick={() => reload(type)} disabled={status === 'refreshing'}>
              {status === 'refreshing' ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {rows.length === 0 ? (
            <div className="empty">
              <p>{needle ? `Nothing matches “${search.trim()}”.` : `There are no ${many.toLowerCase()} yet.${canCreate(type) ? ' Create one to get started.' : ''}`}</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>{columns.map((column) => (
                    <th key={column} scope="col" aria-sort={sort.column === column ? (sort.down ? 'descending' : 'ascending') : undefined}>
                      <button type="button" onClick={() => setSort({ column, down: sort.column === column && !sort.down })}>{label(column)}</button>
                    </th>
                  ))}</tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((item) => (
                    <tr key={item.id}>
                      {columns.map((column, i) => (
                        <td key={column}>
                          {i === 0 ? <a href={paths.item(type, item.id)}>{titleOf(type, item)}</a>
                            : STATUS.includes(column) && typeof item[column] === 'string' ? <span className="status" data-status={item[column].toLowerCase()}>{item[column]}</span>
                              : summary(cell(item, column))}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > shown && <button type="button" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>}
        </>
      )}
    </>
  );
}
