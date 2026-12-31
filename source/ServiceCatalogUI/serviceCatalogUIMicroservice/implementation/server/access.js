// What a signed-in person may do, as { type: 'Read' | 'ReadWrite' }. A type without access is left out.
//
// The entry points of the component's APIs list the operations that the person's token allows.

/** The access that an API's entry point shows. */
export function accessInLinks(links, types) {
  const access = {};
  for (const type of types) {
    const methods = Object.values(links).filter(({ href }) => String(href).endsWith(`/${type}`)).map(({ method }) => method);
    if (methods.includes('POST')) access[type] = 'ReadWrite';
    else if (methods.includes('GET')) access[type] = 'Read';
  }
  return access;
}
