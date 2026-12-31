import { useEffect, useRef, useState } from 'react';
import { AboutLink } from './About.jsx';
import { reload, request, useAccess, useConfig } from './api.js';
import { claimText, filterLog, mergeLog } from './log.js';
import { COMPONENTS, RESOURCES } from './resources.js';
import { describeClaim, describeHeader } from './tokenFields.js';

const POLL_MS = 1500;
const HOVER_MS = 300;
const OPEN = 'log';
const FILTERS = [['all', 'All'], ['identityProvider', 'Identity provider'], ...COMPONENTS.map(({ key, title }) => [key, title]), ['rejected', 'Rejected']];
// The resources of components that check tokens. Without one, there is nothing to see when a token expires.
const CHECKED = Object.keys(RESOURCES).filter((type) => COMPONENTS.find(({ key }) => key === RESOURCES[type].component).accessControl);

const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Whether the panel is open. This survives the trip to the identity provider's sign-in page. */
export function useLogOpen() {
  const [open, setOpen] = useState(() => sessionStorage.getItem(OPEN) === 'yes');
  return [open, (value) => {
    sessionStorage.setItem(OPEN, value ? 'yes' : 'no');
    setOpen(value);
  }];
}

function useLog() {
  const [log, setLog] = useState({ entries: [] });
  const [failed, setFailed] = useState(false);
  const last = useRef(0);

  const read = useRef(async (path = '', method = 'GET') => {
    try {
      const answer = await request(`auth/log?after=${last.current}${path}`, { method });
      setLog((old) => ({ ...answer, readAt: Date.now(), entries: mergeLog(old.entries, answer.entries) }));
      last.current = Math.max(last.current, ...answer.entries.map(({ id }) => id));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }).current;

  useEffect(() => {
    let timer;
    let stopped = false;
    const poll = async () => {
      if (!document.hidden) await read();
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [read]);

  const setLetExpire = (value) => {
    setLog((old) => ({ ...old, letExpire: value })); // the server's answer confirms it
    read(`&letExpire=${value}`, 'POST');
  };
  return { log, failed, setLetExpire };
}

/** How long the current token lasts. Pointing at it, or moving to it with the keyboard, shows what it says. */
function TokenClock({ token, readAt }) {
  const [open, setOpen] = useState(false);
  const closing = useRef(null);
  const show = (value) => { clearTimeout(closing.current); setOpen(value); };
  // The pointer may leave for a moment on its way from the clock into the details.
  const hideSoon = () => { clearTimeout(closing.current); closing.current = setTimeout(() => setOpen(false), HOVER_MS); };
  useEffect(() => () => clearTimeout(closing.current), []);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.round((token.left - Math.max(0, now - readAt)) / 1000);
  const clock = `${Math.floor(Math.abs(seconds) / 60)}:${String(Math.abs(seconds) % 60).padStart(2, '0')}`;
  const text = `Token ${token.number} ${seconds > 0 ? `expires in ${clock}` : `expired ${clock} ago`}`;
  return (
    <div className="token" data-expired={seconds <= 0 || undefined}
      onMouseEnter={() => show(true)} onMouseLeave={hideSoon}
      onFocus={() => show(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) show(false); }}
      onKeyDown={(e) => { if (e.key === 'Escape') show(false); }}>
      {token.decoded ? <button type="button" aria-expanded={open} onClick={() => show(true)}>{text}</button> : text}
      {open && token.decoded && <TokenDetails number={token.number} decoded={token.decoded} />}
    </div>
  );
}

function TokenDetails({ number, decoded }) {
  return (
    <div className="token-details" role="region" aria-label={`Token ${number}, decoded`} tabIndex={0}>
      {[['Header', decoded.header, describeHeader], ['Claims', decoded.claims, describeClaim]].map(([title, part, describe]) => (
        <section key={title}>
          <h3>{title}</h3>
          <dl>
            {Object.entries(part).map(([name, value]) => (
              <div key={name}><dt><abbr title={describe(name)}>{name}</abbr></dt><dd>{claimText(name, value)}</dd></div>
            ))}
          </dl>
        </section>
      ))}
      <p>The signature is left out, so this cannot be used to call a component.</p>
    </div>
  );
}

/** Every call that the interface's server made to the identity provider and the components for this person. */
export default function LogPanel({ onClose }) {
  const { log, failed, setLetExpire } = useLog();
  const { canRead } = useAccess();
  const connected = useConfig().data?.components || [];
  const names = { identityProvider: 'Identity provider', ...Object.fromEntries(COMPONENTS.map(({ key, title }) => [key, connected.find((c) => c.key === key)?.name || title])) };
  const [filter, setFilter] = useState('all');
  const [cleared, setCleared] = useState(0);
  const list = useRef(null);
  const follow = useRef(true);

  const kept = log.entries.filter(({ id }) => id > cleared);
  const shown = filterLog(kept, filter);
  const newest = shown.at(-1)?.id;
  const callable = CHECKED.find(canRead);

  // Stay at the newest call, unless the person scrolled up to read an older one.
  useEffect(() => {
    if (follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [newest, filter]);

  return (
    <section className="log" aria-label="API log">
      <header>
        <h2>API log<AboutLink topic="log" /></h2>
        <div className="filters" role="group" aria-label="Show">
          {FILTERS.map(([value, title]) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {title} <span>{filterLog(kept, value).length}</span>
            </button>
          ))}
        </div>
        {log.token && <TokenClock token={log.token} readAt={log.readAt} />}
        {log.token && CHECKED.length > 0 && (
          <label title="The interface normally renews a token 30 seconds before it expires. With this on, it waits until a component rejects the token.">
            <input type="checkbox" checked={log.letExpire} onChange={(e) => setLetExpire(e.target.checked)} />Let tokens expire
          </label>
        )}
        {log.token && callable && <button type="button" onClick={() => reload(callable)}>Call {COMPONENTS.find(({ key }) => key === RESOURCES[callable].component).title}</button>}
        <button type="button" className="quiet" onClick={() => setCleared(log.entries.at(-1)?.id || 0)}>Clear</button>
        <button type="button" className="quiet" onClick={onClose}>Close</button>
      </header>
      {failed && <p className="error" role="alert">The log could not be updated. Trying again.</p>}
      <div className="log-rows" ref={list} tabIndex={0} role="region" aria-label="Calls"
        onScroll={({ target }) => { follow.current = target.scrollHeight - target.scrollTop - target.clientHeight < 24; }}>
        {shown.length === 0 ? <p className="unset">No calls to show yet.</p> : (
          <table>
            <thead><tr><th scope="col">Time</th><th scope="col">Sent to</th><th scope="col">Call</th><th scope="col">Result</th><th scope="col">What happened</th></tr></thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.id} data-rejected={entry.rejected || undefined} data-no-permission={entry.noPermission || undefined}>
                  <td><time dateTime={new Date(entry.time).toISOString()}>{TIME.format(entry.time)}</time></td>
                  <td><span className="to" data-to={entry.to} title={names[entry.to]}>{names[entry.to]}</span></td>
                  <td><div className="call"><strong>{entry.method}</strong><span className="url" title={entry.url}><bdi dir="ltr">{entry.url}</bdi></span></div></td>
                  <td><strong>{entry.status || entry.result}</strong>{entry.ms !== undefined && <span className="ms"> {entry.ms} ms</span>}</td>
                  <td>{entry.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
