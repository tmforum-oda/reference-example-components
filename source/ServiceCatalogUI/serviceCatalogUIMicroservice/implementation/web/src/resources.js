// What the interface knows about each resource. The fields themselves come from the
// component's own API description, so this file only holds presentation.
export const RESOURCES = {
  serviceCatalog: {
    service: 'catalog', definition: 'ServiceCatalog', one: 'service catalog', many: 'Service catalogs',
    about: 'A named collection of service categories, for example one per brand or partner.',
    columns: ['name', 'lifecycleStatus', 'version', 'lastUpdate'],
  },
  serviceCategory: {
    service: 'catalog', definition: 'ServiceCategory', one: 'service category', many: 'Service categories',
    about: 'Groups service candidates, and other categories, inside a catalog.',
    columns: ['name', 'lifecycleStatus', 'version', 'lastUpdate'],
  },
  serviceCandidate: {
    service: 'catalog', definition: 'ServiceCandidate', one: 'service candidate', many: 'Service candidates',
    about: 'Makes a service specification available in one or more categories.',
    columns: ['name', 'serviceSpecification', 'lifecycleStatus', 'version', 'lastUpdate'],
  },
  serviceSpecification: {
    service: 'catalog', definition: 'ServiceSpecification', one: 'service specification', many: 'Service specifications',
    about: 'Describes a service: what it is and how it can be configured.',
    columns: ['name', 'lifecycleStatus', 'version', 'lastUpdate'],
  },
  serviceLevelObjective: {
    service: 'quality', definition: 'ServiceLevelObjective', one: 'service level objective', many: 'Service level objectives',
    about: 'A quality target for one measured parameter, such as availability of at least 99.9.',
    columns: ['name', 'conformanceComparator', 'conformanceTarget'],
  },
  serviceLevelSpecification: {
    service: 'quality', definition: 'ServiceLevelSpecification', one: 'service level specification', many: 'Service level specifications',
    about: 'A named set of service level objectives.',
    columns: ['name', 'description', 'relatedServiceLevelObjective'],
  },
  importJob: {
    service: 'catalog', definition: 'ImportJob', one: 'import job', many: 'Import jobs', titleField: 'url', noEdit: true,
    about: 'A request to load catalog data from a URL. The API cannot change a job after it is created.',
    columns: ['url', 'status', 'creationDate'],
  },
  exportJob: {
    service: 'catalog', definition: 'ExportJob', one: 'export job', many: 'Export jobs', titleField: 'url', noEdit: true,
    about: 'A request to write catalog data to a URL. The API cannot change a job after it is created.',
    columns: ['url', 'query', 'status', 'creationDate'],
  },
  permissionSpecificationSet: {
    service: 'permissions', definition: 'PermissionSpecificationSet', one: 'permission set', many: 'Permission sets',
    about: 'What a role may do. Each set is stored as a permission specification set in the component’s user roles and permissions API.',
    columns: ['name', 'involvementRole', 'permissionSpecification', 'description'],
  },
};

/** The menu. "about" is the topic of the About page that explains the group. */
export const NAVIGATION = [
  { title: 'Catalog', about: 'TMF633', types: ['serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification'] },
  { title: 'Service levels', about: 'TMF657', types: ['serviceLevelObjective', 'serviceLevelSpecification'] },
  { title: 'Jobs', about: 'importJob', types: ['importJob', 'exportJob'] },
  { title: 'Access', about: 'TMF672', types: ['permissionSpecificationSet'] },
];

/** Suggested values for lifecycleStatus. The API accepts any text. */
export const LIFECYCLE = ['In study', 'In design', 'In test', 'Active', 'Launched', 'Retired', 'Obsolete', 'Rejected'];

/** The resource type a "...Ref" definition points to, if this interface can list it. */
export function refTarget(definitionName = '') {
  if (!definitionName.endsWith('Ref')) return undefined;
  const base = definitionName.slice(0, -3);
  return Object.keys(RESOURCES).find((type) => RESOURCES[type].definition === base);
}

/** Relationship objects whose "id" is another listed resource, which the schema cannot say. */
export const RELATIONSHIPS = { ServiceSpecRelationship: 'serviceSpecification' };

export function titleOf(type, item) {
  return item[RESOURCES[type].titleField || 'name'] || item.name || item.id;
}

const WORDS = { url: 'URL', id: 'ID', href: 'Link', serviceLevelObjectiveParameter: 'Measured parameter',
  serviceLevelObjectiveConsequence: 'Consequences', serviceParmCategory: 'Parameter category',
  serviceParmPerspective: 'Parameter perspective', transformationAlgorithmOfKQI: 'Transformation algorithm of KQI',
  startDateTime: 'Start', endDateTime: 'End', validFor: 'Valid for', isRoot: 'Top-level category', isBundle: 'Bundle',
  parentId: 'Parent category', lastUpdate: 'Last updated', involvementRole: 'Role', permissionSpecification: 'Permissions',
  relatedServiceLevelObjective: 'Service level objectives', category: 'Categories', serviceCandidate: 'Service candidates',
  specCharacteristic: 'Characteristics', serviceSpecRelationship: 'Related specifications', characteristicValueSpecification: 'Possible values',
  serviceLevelSpecification: 'Service level specifications', attachment: 'Attachments', constraint: 'Constraints',
  resourceSpecification: 'Resource specifications', featureSpecification: 'Features', featureSpecCharacteristic: 'Characteristics', entitySpecRelationship: 'Related entity specifications',
  relatedParty: 'Related parties', relatedEntity: 'Related entities', '@referredType': 'Referred type' };

/** "conformanceTarget" becomes "Conformance target". */
export function label(name) {
  if (Object.hasOwn(WORDS, name)) return WORDS[name];
  const words = name.replace(/^@/, '').replace(/([a-z\d])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`);
  return words.charAt(0).toUpperCase() + words.slice(1);
}
