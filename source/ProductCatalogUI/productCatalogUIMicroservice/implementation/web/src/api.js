import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { APIS, RESOURCES, isPermissionSet } from './resources.js';
import { readDescription } from './schema.js';

export class ApiError extends Error {
  constructor(status, body, method) {
    super(body?.message || body?.reason || `The component answered with status ${status}.`);
    this.status = status;
    this.method = method;
  }

  /** Whether the person may not do this, which is how the component is meant to work and not a fault. */
  get noPermission() { return this.status === 403; }

  /** What the person can do about it, where there is something useful to say. */
  get advice() {
    if (this.status === 401 || this.status === 403) {
      return this.status === 401 ? 'Your sign-in has ended. Sign in again, then come back here and try again.'
        : 'Ask whoever manages the roles if you need this.';
    }
    if (this.status === 502 || this.status === 504) return 'Check that the component’s pods are running, then try again.';
    return undefined;
  }
}

export async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { message: 'The interface lost its connection to its server.' }, method);
  }
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
  if (!response.ok) throw new ApiError(response.status, data, method);
  return data;
}

export const pathOf = (type, id) => `api/${RESOURCES[type].api}/${RESOURCES[type].path}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;

export const create = (type, body) => request(pathOf(type), { method: 'POST', body });
export const update = (type, id, body) => request(pathOf(type, id), { method: 'PATCH', body });
export const remove = (type, id) => request(pathOf(type, id), { method: 'DELETE' });

// A small shared cache: one entry per list, API description and config document.
const cache = new Map();
const listeners = new Set();
const EMPTY = { status: 'loading' };
const CONFIG = 'config.json';

function put(key, entry) {
  cache.set(key, entry);
  listeners.forEach((listener) => listener());
}

// Without sign-in there is no "access", and the interface offers everything that the component has. A component
// that is not connected has nothing to offer.
const accessTo = (type) => {
  const { user, components = [] } = cache.get(CONFIG)?.data || {};
  if (components.find(({ key }) => key === RESOURCES[type].component)?.problem) return [];
  return (user ? user.access[type] : RESOURCES[type].operations) || [];
};
const typeIn = (key) => Object.keys(RESOURCES).find((type) => pathOf(type) === key);

const DESCRIPTIONS = Object.fromEntries(Object.keys(APIS).map((api) => [`api/${api}/api-docs`, api]));
const read = async (key) => {
  if (!Object.hasOwn(DESCRIPTIONS, key)) return request(key);
  const data = await request(key).catch((error) => {
    // Some components do not publish a description, or their gateway does not reach it.
    if (error.status !== 404) throw error;
    return request(`${key}-copy`);
  });
  return readDescription(data, DESCRIPTIONS[key]);
};

const latest = new Map();
export async function load(key) {
  // Asking for a list that the role does not include would only be refused.
  if (typeIn(key) && !accessTo(typeIn(key)).includes('GET')) return put(key, { status: 'ready', data: [] });
  const turn = (latest.get(key) || 0) + 1;
  latest.set(key, turn);
  const previous = cache.get(key);
  put(key, { ...previous, status: previous?.data ? 'refreshing' : 'loading' });
  let entry;
  try {
    entry = { status: 'ready', data: await read(key) };
  } catch (error) {
    entry = { status: 'failed', error, data: previous?.data };
    if (error.status === 401 && key !== CONFIG) load(CONFIG); // shows the sign-in page if the session is gone
  }
  // A slower, older answer must not overwrite a newer one.
  if (latest.get(key) === turn) put(key, entry);
  return undefined;
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

export function useDocument(key) {
  const entry = useSyncExternalStore(subscribe, () => (key && cache.get(key)) || EMPTY);
  useEffect(() => { if (key && !cache.has(key)) load(key); }, [key]);
  return entry;
}

export const useConfig = () => useDocument(CONFIG);

/** What the signed-in person may do with each type of resource. */
export function useAccess() {
  useConfig();
  const can = (operation) => (type) => accessTo(type).includes(operation);
  const { user, components = [] } = cache.get(CONFIG)?.data || {};
  const available = (type) => !user?.problems?.[RESOURCES[type].component] && !components.find(({ key }) => key === RESOURCES[type].component)?.problem;
  return { available, canRead: can('GET'), canCreate: can('POST'), canEdit: can('PATCH'), canDelete: can('DELETE') };
}

export async function signOut() {
  const { url } = await request('auth/logout', { method: 'POST' });
  window.location.assign(url);
}

export const reload = (type) => load(pathOf(type));
export const useList = (type) => useDocument(pathOf(type));
export const specOf = (type) => `api/${RESOURCES[type].api}/api-docs`;
export const useSpec = (type) => useDocument(isPermissionSet(type) ? undefined : specOf(type));

/** Every list at once, as { type: { status, data, error } }. "types" must be a constant array. */
export function useLists(types) {
  const last = useRef(null);
  const read = useCallback(() => {
    const entries = types.map((type) => cache.get(pathOf(type)) || EMPTY);
    if (!last.current || entries.some((entry, i) => entry !== last.current.entries[i])) {
      last.current = { entries, value: Object.fromEntries(types.map((type, i) => [type, entries[i]])) };
    }
    return last.current.value;
  }, [types]);
  const value = useSyncExternalStore(subscribe, read);
  useEffect(() => { types.forEach((type) => { if (!cache.has(pathOf(type))) reload(type); }); }, [types]);
  return value;
}
