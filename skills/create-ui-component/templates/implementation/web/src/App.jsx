import { useEffect, useRef, useState } from 'react';
import { load, signOut, useAccess, useConfig } from './api.js';
import { AboutLink, AboutProvider, useAbout } from './About.jsx';
import LogPanel, { useLogOpen } from './LogPanel.jsx';
import PermissionEditor from './PermissionEditor.jsx';
import ResourceEditor from './ResourceEditor.jsx';
import ResourceList from './ResourceList.jsx';
import ResourceMap from './ResourceMap.jsx';
import ResourceView from './ResourceView.jsx';
import { COMPONENTS, MAP_COLUMNS, NAVIGATION, RESOURCES, TITLE, isPermissionSet } from './resources.js';
import { paths, useRoute } from './router.js';
import { Dialog, Empty, Loading, Problem } from './ui.jsx';

/** Nothing else is shown until it is known who is using the interface. */
export default function App() {
  const { data, error } = useConfig();
  const [logOpen, setLogOpen] = useLogOpen();
  // The log belongs to a signed-in person. It stays open when their session ends, to show why.
  const log = data?.signIn && logOpen && <LogPanel onClose={() => setLogOpen(false)} />;
  return (
    <AboutProvider>
      <div className={log ? 'with-log' : undefined}>
        {data && (data.signIn ? data.user && !data.user.missingRole : true)
          ? <Shell config={data} logOpen={logOpen} onLog={setLogOpen} /> : <Welcome data={data} error={error} />}
        {log}
      </div>
    </AboutProvider>
  );
}

function Welcome({ data, error }) {
  const openAbout = useAbout();
  return (
    <main className="welcome">
      <h1>{TITLE}</h1>
      {data && (data.user ? <NoRole user={data.user} /> : <SignIn url={data.signIn} />)}
      {!data && error && <Problem title="The interface could not start" error={error} onRetry={() => load('config.json')} />}
      {!data && !error && <Loading />}
      <button type="button" className="link" onClick={() => openAbout('interface')}>About this interface</button>
      {data?.signIn && <button type="button" className="link" onClick={() => openAbout('authentication')}>How signing in works</button>}
    </main>
  );
}

/** Signed in, but without the role that opens the interface. */
function NoRole({ user }) {
  const [failure, setFailure] = useState(null);
  return (
    <>
      <div className="problem" role="alert">
        <strong>Your account can’t use this interface</strong>
        <p>You are signed in as {user.name}. Ask whoever manages accounts for the role “{user.missingRole}”, then sign in again.</p>
      </div>
      <button type="button" className="primary" onClick={() => signOut().catch(setFailure)}>Sign out</button>
      {failure && <p className="error" role="alert">You are still signed in. {failure.message}</p>}
    </>
  );
}

function SignIn({ url }) {
  const failed = new URLSearchParams(window.location.search).get('signin') === 'failed';
  const page = window.location.hash;
  return (
    <>
      {failed && <div className="problem" role="alert"><strong>You were not signed in</strong><p>Try again. If it keeps failing, the interface’s log says why.</p></div>}
      <p>Sign in to see what your roles cover.</p>
      <a className="button primary" href={page ? `${url}?return=${encodeURIComponent(page)}` : url}>Sign in</a>
    </>
  );
}

function Shell({ config, logOpen, onLog }) {
  const openAbout = useAbout();
  const { canRead } = useAccess();
  const problems = COMPONENTS.map(({ key, title }) => ({ key, title, problem: config.components.find((c) => c.key === key)?.problem || config.user?.problems?.[key] }))
    .filter(({ problem }) => problem);
  const refusing = COMPONENTS.filter(({ key }) => config.user?.noPermission?.includes(key));
  const [signOutFailure, setSignOutFailure] = useState(null);
  const { route, blocked, stay, leave } = useRoute();
  const [notice, setNotice] = useState(null);
  const main = useRef(null);
  const place = `${route.type}/${route.page}/${route.id}`;

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Tell screen readers and the tab strip that the page changed.
  const firstPage = useRef(true);
  useEffect(() => {
    const heading = main.current?.querySelector('h1');
    document.title = heading ? `${heading.textContent} | ${TITLE}` : TITLE;
    if (!firstPage.current) heading?.focus({ preventScroll: true });
    firstPage.current = false;
  }, [place]);

  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current.focus(); }}>Skip to content</a>
      <nav className="side" aria-label="Resources">
        <div className="brand">
          <strong>{TITLE}</strong>
          <button type="button" className="help-button" onClick={() => openAbout('interface')}>Help</button>
          {config.components.filter(({ name }) => name).map(({ key, name }) => <span key={key} title="A component that this interface works with">{name}<br /></span>)}
          {problems.map(({ key, title, problem }) => <p key={key} className="warning" role="alert"><strong>{title}</strong>{problem}</p>)}
          {refusing.map(({ key, title }) => <p key={key} className="no-access">You don’t have permission to use {title}.</p>)}
        </div>
        {MAP_COLUMNS.length > 0 && <a className="nav-map" href={paths.map} aria-current={route.page === 'map' ? 'page' : undefined}>Map</a>}
        {NAVIGATION.map((group) => ({ ...group, types: group.types.filter(canRead) })).filter((group) => group.types.length).map((group) => (
          <section key={group.title}>
            <h2>{group.title}<AboutLink topic={group.about} /></h2>
            <ul>
              {group.types.map((type) => (
                <li key={type}>
                  <a href={paths.list(type)} aria-current={route.type === type ? 'page' : undefined}>
                    <i className="port" data-type={type} />{RESOURCES[type].many}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {config.user && (
          <div className="account">
            <span>Signed in as <strong>{config.user.name}</strong><AboutLink topic="authentication" /></span>
            <button type="button" onClick={() => onLog(!logOpen)}>{logOpen ? 'Hide API log' : 'Show API log'}</button>
            <button type="button" onClick={() => signOut().catch(setSignOutFailure)}>Sign out</button>
            {signOutFailure && <p className="error" role="alert">You are still signed in. {signOutFailure.message}</p>}
          </div>
        )}
      </nav>
      <main id="main" ref={main} tabIndex={-1} key={place}>
        <Page route={route} onDone={setNotice} />
      </main>
      <div className="notice" role="status">{notice && <p>{notice}</p>}</div>
      {blocked && (
        <Dialog title="Leave without saving?" onClose={stay}>
          <p>The changes in this form have not been saved.</p>
          <div className="actions">
            <button type="button" className="danger" onClick={leave}>Leave without saving</button>
            <button type="button" onClick={stay}>Keep editing</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Page({ route, onDone }) {
  const { type, page, id } = route;
  const { canRead, canCreate, canEdit } = useAccess();
  if (page === 'map') {
    const first = NAVIGATION.flatMap(({ types }) => types).find(canRead);
    if (first && MAP_COLUMNS.length) return <ResourceMap />;
    return first ? <ResourceList type={first} /> : <Empty title="Nothing to show"><p>You don’t have permission to see anything here. Ask whoever manages the roles if you need it.</p></Empty>;
  }
  if (!Object.hasOwn(RESOURCES, type)) {
    return <Empty title="Page not found"><p>Choose a resource from the menu.</p></Empty>;
  }
  if (!canRead(type) || (page === 'new' && !canCreate(type)) || (page === 'edit' && !canEdit(type))) {
    return <Empty title="You don’t have permission to see this page"><p>Ask whoever manages the roles if you need it.</p></Empty>;
  }
  if (page === 'list') return <ResourceList type={type} />;
  if (page === 'item') return <ResourceView type={type} id={id} onDone={onDone} />;
  const Editor = isPermissionSet(type) ? PermissionEditor : ResourceEditor;
  return <Editor type={type} id={page === 'edit' ? id : undefined} onDone={onDone} />;
}
