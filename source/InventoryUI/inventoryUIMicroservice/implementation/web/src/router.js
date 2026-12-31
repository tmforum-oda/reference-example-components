import { useEffect, useState } from 'react';

export const paths = {
  map: '#/map',
  list: (type) => `#/${type}`,
  create: (type) => `#/${type}/new`,
  item: (type, id) => `#/${type}/item/${encodeURIComponent(id)}`,
  edit: (type, id) => `#/${type}/item/${encodeURIComponent(id)}/edit`,
};

export function parse(hash) {
  const [type, page, id, action] = hash.replace(/^#\/?/, '').split('/');
  if (!type || type === 'map') return { page: 'map' };
  if (page === 'new') return { type, page: 'new' };
  if (page === 'item' && id) return { type, page: action === 'edit' ? 'edit' : 'item', id: decode(id) };
  return { type, page: 'list' };
}

function decode(id) {
  try { return decodeURIComponent(id); } catch { return id; }
}

let dirty = false;
export function setDirty(value) { dirty = value; }

export function navigate(path) {
  dirty = false;
  window.location.hash = path;
}

/** The current route, plus the page someone tried to open while a form had unsaved changes. */
export function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  const [blocked, setBlocked] = useState(null);

  useEffect(() => {
    let current = window.location.hash;
    const onHashChange = () => {
      const next = window.location.hash;
      if (next === current) return;
      if (dirty) {
        window.history.replaceState(null, '', current || '#/map');
        setBlocked(next);
        return;
      }
      current = next;
      setHash(next);
      window.scrollTo(0, 0);
    };
    const onBeforeUnload = (event) => { if (dirty) event.preventDefault(); };
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  return {
    route: parse(hash),
    blocked,
    stay: () => setBlocked(null),
    leave: () => { setBlocked(null); navigate(blocked); },
  };
}
