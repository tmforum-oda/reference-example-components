// What a signed-in person may do, as { type: ['GET', 'POST', ...] }. A type without access is left out.
//
// The entry point of a component's API lists its operations. A component that checks tokens only lists
// the ones that the person's token allows. A component without access checks lists everything.

/** The operations on each resource that an API's entry point shows, of the ones that the interface uses. */
export function accessInLinks(links, resources) {
  const access = {};
  for (const [path, { type, operations }] of Object.entries(resources)) {
    const collection = `/${path}`;
    const shown = Object.values(links).filter(({ href, method }) => {
      const at = String(href).replace(/\/\{[^/]*\}$/, '/{id}');
      return method && at.endsWith(['PATCH', 'DELETE'].includes(method) ? `${collection}/{id}` : collection);
    }).map(({ method }) => method);
    const allowed = operations.filter((operation) => shown.includes(operation));
    if (allowed.length) access[type] = allowed;
  }
  return access;
}

/** Everything that the interface can do, for an API whose entry point does not say. */
export const allAccess = (resources) => Object.fromEntries(Object.values(resources).map(({ type, operations }) => [type, operations]));
