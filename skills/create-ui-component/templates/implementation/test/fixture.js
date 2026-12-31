// A configuration for the tests: a catalog component that checks tokens, and an inventory component that does
// not and whose entry point does not list its operations.
const ALL = ['GET', 'POST', 'PATCH', 'DELETE'];
const resource = (type, definition, operations = ALL, more = {}) => ({
  type, path: type, definition, operations, one: type, many: definition, about: `About ${type}.`, columns: ['name'], ...more });
const api = (key, dependencyName, resources, more = {}) => ({
  key, id: key.toUpperCase(), title: `${key} API`, about: `About ${key}.`, dependencyName, entryPoint: true, docs: '/api-docs', resources, ...more });

export const CONFIG = {
  name: 'TestUI', component: 'testui', title: 'Test', about: [], map: ['serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification', 'service'],
  components: [
    { key: 'catalog', title: 'Service Catalog', about: 'What can be offered.', accessControl: true, apis: [
      api('catalog', 'servicecatalogmanagement', [
        resource('serviceCatalog', 'ServiceCatalog'), resource('serviceCategory', 'ServiceCategory'), resource('serviceCandidate', 'ServiceCandidate'),
        resource('serviceSpecification', 'ServiceSpecification'),
        resource('importJob', 'ImportJob', ['GET', 'POST', 'DELETE'], { linked: false, byOrganization: false }),
      ]),
      api('quality', 'servicequalitymanagement', [resource('serviceLevelObjective', 'ServiceLevelObjective'), resource('serviceLevelSpecification', 'ServiceLevelSpecification')]),
      api('permissions', 'userrolesandpermissions', [resource('permissionSpecificationSet', 'PermissionSpecificationSet')]),
    ] },
    { key: 'inventory', title: 'Service Inventory', about: 'What customers have.', accessControl: false, apis: [
      api('inventory', 'serviceinventory', [resource('service', 'Service')], { entryPoint: false, docs: 'api-docs' }),
    ] },
  ],
  navigation: [], labels: {}, topics: [], attributeTopics: {},
};
