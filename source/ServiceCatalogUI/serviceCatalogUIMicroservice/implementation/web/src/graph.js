// How the catalog's resources point at each other.

/** Every other resource that refers to this one, found by its id anywhere in the record. */
export function findUses(lists, type, id) {
  const uses = [];
  for (const [otherType, items] of Object.entries(lists)) {
    for (const item of items || []) {
      if (otherType === type && item.id === id) continue;
      if (mentions(item, id, true)) uses.push({ type: otherType, item });
    }
  }
  return uses;
}

function mentions(value, id, top) {
  if (Array.isArray(value)) return value.some((v) => mentions(v, id));
  if (!value || typeof value !== 'object') return false;
  if (!top && value.id === id) return true;
  if (value.parentId === id) return true;
  return Object.values(value).some((v) => mentions(v, id));
}

export const MAP_COLUMNS = ['serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification'];

/** Links between the map's columns, always from the containing side to the contained side. */
export function buildLinks(lists) {
  const known = new Set(MAP_COLUMNS.flatMap((type) => (lists[type] || []).map((item) => item.id)));
  const links = new Map();
  const add = (from, to) => { if (known.has(from) && known.has(to) && from !== to) links.set(`${from}|${to}`, { from, to }); };
  for (const c of lists.serviceCatalog || []) for (const ref of c.category || []) add(c.id, ref.id);
  for (const c of lists.serviceCategory || []) {
    if (c.parentId) add(c.parentId, c.id);
    for (const ref of c.category || []) add(c.id, ref.id);
    for (const ref of c.serviceCandidate || []) add(c.id, ref.id);
  }
  for (const c of lists.serviceCandidate || []) {
    for (const ref of c.category || []) add(ref.id, c.id);
    if (c.serviceSpecification) add(c.id, c.serviceSpecification.id);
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
