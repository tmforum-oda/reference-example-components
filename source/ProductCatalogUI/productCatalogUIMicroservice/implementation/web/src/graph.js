// How resources point at each other. A reference is the id of one inside another, whichever component has them.

/** The ids that a record refers to. */
function idsIn(value, top = true) {
  if (Array.isArray(value)) return value.flatMap((entry) => idsIn(entry, false));
  if (!value || typeof value !== 'object') return [];
  return [...(!top && value.id ? [value.id] : []), ...(value.parentId ? [value.parentId] : []), ...Object.values(value).flatMap((entry) => (
    entry && typeof entry === 'object' ? idsIn(entry, false) : []))];
}

/** Every other resource that refers to this one. */
export function findUses(lists, type, id) {
  const uses = [];
  for (const [otherType, items] of Object.entries(lists)) {
    for (const item of items || []) {
      if (otherType === type && item.id === id) continue;
      if (idsIn(item).includes(id)) uses.push({ type: otherType, item });
    }
  }
  return uses;
}

/**
 * Links between the columns of the map, from left to right whichever side has the reference. Inside a
 * column they run from a parent to its child, or from the resource that has the reference.
 */
export function buildLinks(lists, columns) {
  const columnOf = new Map(columns.flatMap((type, i) => (lists[type] || []).map((item) => [item.id, i])));
  const links = new Map();
  for (const [i, type] of columns.entries()) {
    for (const item of lists[type] || []) {
      for (const id of idsIn(item)) {
        if (!columnOf.has(id) || id === item.id) continue;
        const backwards = columnOf.get(id) < i || (columnOf.get(id) === i && (item.parentId || item.parent?.id) === id);
        const [from, to] = backwards ? [id, item.id] : [item.id, id];
        links.set(`${from}|${to}`, { from, to });
      }
    }
  }
  return [...links.values()];
}

/** The item, everything it contains, and everything that contains it. */
export function connected(links, id) {
  const walk = (next) => {
    const seen = new Set([id]);
    const queue = [id];
    while (queue.length) {
      const current = queue.pop();
      for (const link of links) {
        const neighbour = next(link, current);
        if (neighbour && !seen.has(neighbour)) { seen.add(neighbour); queue.push(neighbour); }
      }
    }
    return seen;
  };
  const down = walk((l, at) => (l.from === at ? l.to : undefined));
  const up = walk((l, at) => (l.to === at ? l.from : undefined));
  return { ids: new Set([...down, ...up]), has: (l) => (down.has(l.from) && down.has(l.to)) || (up.has(l.from) && up.has(l.to)) };
}

// People recognise these by their id, and no interface has a page for them.
const KNOWN_BY_ID = /party|organization|individual|account|place/i;

/**
 * Whether a value refers to a record that has a name. If the person cannot open that record, its name says enough:
 * the id, address and version are only of use to someone who can.
 */
export function isNamedReference(key, value) {
  if (!value?.id || !value.name || KNOWN_BY_ID.test(`${key} ${value['@referredType'] || ''}`)) return false;
  if (value.href || value['@referredType']) return true;
  return Object.keys(value).every((part) => part.startsWith('@') || ['id', 'name', 'version'].includes(part));
}
