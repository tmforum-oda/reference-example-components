const MAX_SHOWN = 1000;

/** Adds new entries. Two reads can overlap, so an entry may arrive twice. */
export function mergeLog(old, added) {
  const last = old.at(-1)?.id || 0;
  const fresh = added.filter(({ id }) => id > last);
  return fresh.length ? [...old, ...fresh].slice(-MAX_SHOWN) : old;
}

const TIMES = ['exp', 'iat', 'nbf', 'auth_time'];
const TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** The value of a claim, with a time also shown as a date. */
export function claimText(name, value) {
  if (TIMES.includes(name) && Number.isFinite(value)) return `${value} (${TIME.format(value * 1000)})`;
  return typeof value === 'object' && value !== null ? JSON.stringify(value, null, 2) : String(value);
}

export function filterLog(entries, filter) {
  if (filter === 'all') return entries;
  return entries.filter((entry) => (filter === 'rejected' ? entry.rejected || entry.noPermission : entry.to === filter));
}
