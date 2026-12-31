// What the interface knows about each resource, from ui.config.json. The fields themselves come from the
// description that each API publishes, so the configuration only holds presentation.
import config from '../../ui.config.json';

export const TITLE = config.title;
export const COMPONENTS = config.components;

/** Every API by its key, with the component that it belongs to. */
export const APIS = Object.fromEntries(COMPONENTS.flatMap((component) => component.apis.map((api) => [api.key, { ...api, component }])));

/** Every type of resource. "api" and "component" are keys. */
export const RESOURCES = Object.fromEntries(Object.values(APIS).flatMap(({ key, component, resources }) => (
  resources.map(({ type, ...resource }) => [type, { titleField: 'name', ...resource, api: key, component: component.key }]))));

const types = Object.keys(RESOURCES);
export const isPermissionSet = (type) => RESOURCES[type].definition === 'PermissionSpecificationSet';

/** The menu. "about" is the topic of the help page that explains the group. */
export const NAVIGATION = config.navigation;

/** The resources that can refer to each other. Reading one of them loads all of them, to follow the links. */
export const LINKABLE = types.filter((type) => !isPermissionSet(type) && RESOURCES[type].linked !== false);

/** The columns of the map, from what contains to what is contained. Empty means no map. */
export const MAP_COLUMNS = config.map || [];

/** Suggested values for lifecycleStatus. The API accepts any text. */
export const LIFECYCLE = ['In study', 'In design', 'In test', 'Active', 'Launched', 'Retired', 'Obsolete', 'Rejected'];

/** The name of a definition without what says that it is for a reference, or for creating or changing. */
export const plainName = (name = '') => name.replace(/_(FVO|MVO|Create|Update)$/, '');

/**
 * The resource type that a "...Ref" or "...RefOrValue" definition points to, if this interface can list it. It can
 * be in another component. If several APIs have it, the one that makes the reference comes first.
 */
export function refTarget(definitionName, api) {
  const [, base] = plainName(definitionName).match(/^(.+)Ref(?:OrValue)?$/) || [];
  return base && typeOf(base, api);
}

function typeOf(definition, api) {
  const found = LINKABLE.filter((type) => RESOURCES[type].definition === definition);
  return found.find((type) => RESOURCES[type].api === api) || found[0];
}

/**
 * The types that an order form needs, if this interface lists product orders and what can be ordered. Without
 * them, the items of an order are edited like any other list.
 */
export const ORDERING = (() => {
  const [offering, specification, product, price] = ['ProductOffering', 'ProductSpecification', 'Product', 'ProductOfferingPrice'].map((name) => typeOf(name));
  return offering && specification && typeOf('ProductOrder') ? { offering, specification, product, price } : undefined;
})();
export const ORDERING_TYPES = ORDERING ? Object.values(ORDERING).filter(Boolean) : [];

/** For a relationship or bundle entry whose "id" is another listed resource, such as ServiceSpecRelationship or BundledProductOffering. */
export function relationshipTarget(definitionName, api) {
  const name = plainName(definitionName);
  const base = name.replace(/^Bundled/, '').replace(/Relationship$/, '');
  return base !== name && typeOf(base.replace(/Spec$/, 'Specification'), api);
}

export function titleOf(type, item) {
  return item[RESOURCES[type].titleField] || item.name || item.id;
}

/** An amount with its unit, such as a price of { value: 28, unit: 'GBP' }, as text. Nothing for anything else. */
export function amountText(value) {
  if (value === null || typeof value !== 'object' || typeof value.value !== 'number') return undefined;
  return Object.keys(value).every((key) => ['value', 'unit'].includes(key) || key.startsWith('@')) ? [value.value, value.unit].filter((part) => part !== undefined && part !== '').join(' ') : undefined;
}

/** Whether an attribute holds characteristics of a specification or offering, such as productSpecCharacteristic. */
export const hasCharacteristics = (name) => /(Spec|Offering)Characteristic$/.test(name);

const WORDS = { url: 'URL', id: 'ID', href: 'Link', startDateTime: 'Start', endDateTime: 'End', validFor: 'Valid for', isBundle: 'Bundle',
  lastUpdate: 'Last updated', involvementRole: 'Role', permissionSpecification: 'Permissions', specCharacteristic: 'Characteristics',
  characteristicValueSpecification: 'Possible values', attachment: 'Attachments', constraint: 'Constraints', relatedParty: 'Related parties',
  relatedEntity: 'Related entities', note: 'Notes', '@referredType': 'Referred type', ...config.labels };

/** "conformanceTarget" becomes "Conformance target". */
export function label(name) {
  if (Object.hasOwn(WORDS, name)) return WORDS[name];
  const words = name.replace(/^@/, '').replace(/([a-z\d])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`);
  return words.charAt(0).toUpperCase() + words.slice(1);
}
