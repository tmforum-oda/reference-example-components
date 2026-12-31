import { useEffect, useRef } from 'react';
import { AboutLink } from './About.jsx';
import { useConfig } from './api.js';
import { RESOURCES, titleOf } from './resources.js';
import { paths } from './router.js';

/** Why something did not work. Where the person has no permission for it, this says so and does not look like an error. */
export function Problem({ error, title, onRetry, children }) {
  const box = useRef(null);
  const signIn = useConfig().data?.signIn;
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  if (error?.noPermission) {
    const reading = error.method === 'GET';
    return (
      <div className="no-permission" role="status" ref={box}>
        <strong>You don’t have permission to {reading ? 'see' : 'do'} this</strong>
        {!reading && <p>{title}.</p>}
        <p>{error.message}</p>
        <p>{error.advice}</p>
      </div>
    );
  }
  return (
    <div className="problem" role="alert" ref={box}>
      <strong>{title}</strong>
      {children || <><p>{error.message}</p>{error.advice && <p>{error.advice}</p>}</>}
      {error?.status === 401 && signIn && <p><a href={signIn} target="_blank" rel="noreferrer">Sign in again in a new tab</a></p>}
      {onRetry && <button type="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ title, children }) {
  return <div className="empty"><h1 tabIndex={-1}>{title}</h1>{children}</div>;
}

export function Loading() {
  return <p className="loading" role="status">Loading…</p>;
}

export function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

export function ResourceLink({ type, item }) {
  return (
    <a className="reslink" href={paths.item(type, item.id)}>
      <i className="port" data-type={type} aria-hidden="true" />{titleOf(type, item)}
    </a>
  );
}

export function Heading({ type, title, children }) {
  return (
    <header className="heading">
      <div>
        <h1 tabIndex={-1}>{title}</h1>
        <p><i className="port" data-type={type} aria-hidden="true" />{RESOURCES[type].many}<AboutLink topic={type} /></p>
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : DATE.format(date);
}
export const looksLikeDate = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value);
