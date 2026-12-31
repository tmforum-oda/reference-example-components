// What ui.config.json says, in the form that the server uses.

/**
 * @returns components: each with its key, title and the keys of its APIs
 *          apis: by key, with their component, and their resources as { path: { type, operations } }
 */
export function modelOf(config) {
  const components = config.components.map(({ key, title, apis }) => ({ key, title, apis: apis.map((api) => api.key) }));
  const apis = Object.fromEntries(config.components.flatMap((component) => component.apis.map((api) => [api.key, {
    key: api.key,
    title: api.title,
    component: component.key,
    componentTitle: component.title,
    dependencyName: api.dependencyName,
    entryPoint: api.entryPoint !== false,
    docs: api.docs,
    resources: Object.fromEntries(api.resources.map(({ type, path, operations }) => [path, { type, operations }])),
  }])));
  return { components, apis };
}
