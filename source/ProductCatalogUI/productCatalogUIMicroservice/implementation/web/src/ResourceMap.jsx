import { useLayoutEffect, useRef, useState } from 'react';
import { AboutLink } from './About.jsx';
import { reload, useAccess, useLists } from './api.js';
import { buildLinks, connected } from './graph.js';
import { MAP_COLUMNS, RESOURCES, titleOf } from './resources.js';
import { paths } from './router.js';
import { Problem } from './ui.jsx';

/** The resources drawn as a patch panel: each link between two resources is a cable. */
export default function ResourceMap() {
  const lists = useLists(MAP_COLUMNS);
  const { available, canRead, canCreate } = useAccess();
  const [selected, setSelected] = useState(null);
  const [cables, setCables] = useState([]);
  const panel = useRef(null);

  const data = Object.fromEntries(MAP_COLUMNS.map((type) => [type, lists[type].data || []]));
  const links = buildLinks(data, MAP_COLUMNS);
  const selectedType = MAP_COLUMNS.find((type) => data[type].some((i) => i.id === selected));
  const chosen = [selectedType, selected];
  const active = selectedType ? connected(links, selected) : null;
  const failed = MAP_COLUMNS.filter((type) => lists[type].error && !lists[type].error.noPermission);

  // Read the drawn position of both ends of every link, again whenever the layout changes.
  const signature = MAP_COLUMNS.map((type) => data[type].map((i) => `${i.id}${titleOf(type, i)}`).join()).join('|');
  useLayoutEffect(() => {
    const draw = () => {
      const box = panel.current.getBoundingClientRect();
      const ends = new Map([...panel.current.querySelectorAll('[data-id]')].map((el) => [el.dataset.id, el]));
      setCables(links.map((link) => {
        const [a, b] = [ends.get(link.from), ends.get(link.to)];
        if (!a || !b) return null;
        const [from, to] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
        const y1 = from.top + from.height / 2 - box.top;
        const y2 = to.top + to.height / 2 - box.top;
        const colour = b.dataset.type;
        if (a.dataset.type === b.dataset.type) {
          const x = from.left - box.left;
          return { ...link, colour, d: `M${x} ${y1} C${x - 28} ${y1} ${x - 28} ${y2} ${x} ${y2}` };
        }
        const x1 = from.right - box.left;
        const x2 = to.left - box.left;
        const bend = (x2 - x1) / 2;
        return { ...link, colour, d: `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` };
      }).filter(Boolean));
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(panel.current);
    return () => observer.disconnect();
    // "links" is rebuilt on every render; the signature and lists say when it really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, lists]);

  return (
    <>
      <header className="heading">
        <div>
          <div className="titled"><h1 tabIndex={-1}>Map</h1><AboutLink topic="map" /></div>
          <p>Select a resource to trace everything that it is linked to.</p>
        </div>
        <div className="actions">{active && <a className="button primary" href={paths.item(...chosen)}>Open {titleOf(chosen[0], data[chosen[0]].find((i) => i.id === chosen[1]))}</a>}
          {active && <button type="button" onClick={() => setSelected(null)}>Clear selection</button>}</div>
      </header>
      {failed.length > 0 && (
        <Problem title={`${failed.map((type) => RESOURCES[type].many).join(', ')} could not be loaded`}
          error={lists[failed[0]].error} onRetry={() => failed.forEach(reload)} />
      )}
      <div className="panel" ref={panel} style={{ '--columns': MAP_COLUMNS.length }}>
        <svg className="cables" aria-hidden="true">
          {cables.map((cable) => (
            <path key={`${cable.from}|${cable.to}`} d={cable.d} data-type={cable.colour}
              className={active ? (active.has(cable) ? 'lit' : 'dim') : undefined} />
          ))}
        </svg>
        {MAP_COLUMNS.map((type) => (
          <section key={type}>
            <h2><a href={paths.list(type)}>{RESOURCES[type].many}</a><AboutLink topic={type} /></h2>
            {!lists[type].data && !lists[type].error && <p className="help">Loading…</p>}
            {(!canRead(type) || lists[type].error?.noPermission) && <p className="help">{available(type) ? 'You don’t have permission to see these.' : 'These are not available now.'}</p>}
            {canRead(type) && lists[type].data?.length === 0 && <p className="help">None yet. {canCreate(type) && <a href={paths.create(type)}>Create {RESOURCES[type].one}</a>}</p>}
            <ul>
              {data[type].map((item) => (
                <li key={item.id} data-id={item.id} data-type={type} className={active && !active.ids.has(item.id) ? 'dim' : undefined}>
                  <button type="button" aria-pressed={selected === item.id} onClick={() => setSelected(selected === item.id ? null : item.id)}>
                    {titleOf(type, item)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
