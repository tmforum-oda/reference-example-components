// Permission specification sets (TMF672), as edited in the access table.
//
// "function" is a resource's class name, "action" is Read or ReadWrite, and permissions carry an
// "organizationId" characteristic with the ids of the organizations whose data they cover, or "*" for
// all of them. Components with the access checks of add-component-access-control enforce this format.
// Resources with "byOrganization": false in ui.config.json have no such limit.
import { RESOURCES, isPermissionSet } from './resources.js';

// The permission sets of a component only cover its own resources.
const component = Object.keys(RESOURCES).filter(isPermissionSet).map((type) => RESOURCES[type].component)[0];

/** The resources in the table. "scoped" ones are limited to the organizations chosen for the role. */
export const GRID = Object.keys(RESOURCES)
  .filter((type) => RESOURCES[type].component === component && !isPermissionSet(type))
  .map((type) => ({ type, function: RESOURCES[type].definition, title: RESOURCES[type].many, scoped: RESOURCES[type].byOrganization !== false }));

export const LEVELS = [
  { value: '', title: 'No access' },
  { value: 'Read', title: 'Read' },
  { value: 'ReadWrite', title: 'Read and write' },
];

export const ORGANIZATION_LIMIT = 'organizationId';
export const ALL_ORGANIZATIONS = '*';

/** The resources whose owner limits who sees them. */
export const OWNED = GRID.filter((row) => row.scoped).map((row) => row.type);

/**
 * The organizations that own something, by name. TM Forum APIs record the owner as a related party
 * with the role "Owner" that refers to an Organization.
 */
export function ownersOf(items) {
  const owners = new Map();
  for (const item of items) {
    for (const related of item.relatedParty || []) {
      const party = related.partyOrPartyRole || related; // v5 has a reference inside the related party
      if (related.role?.toLowerCase() !== 'owner' || party['@referredType']?.toLowerCase() !== 'organization') continue;
      const owner = owners.get(party.id) || { id: party.id, count: 0 };
      owner.name ||= party.name; // some resources only have the id of their owner
      owner.count += 1;
      owners.set(party.id, owner);
    }
  }
  return [...owners.values()].map((owner) => ({ ...owner, name: owner.name || owner.id })).sort((a, b) => a.name.localeCompare(b.name));
}

const rowOf = (permission) => GRID.find((row) => row.function === permission.function);
const levelOf = (permission) => LEVELS.find((l) => l.value && l.value.toLowerCase() === permission.action?.toLowerCase())?.value;

/** The text values of a characteristic, for example the organization ids it lists. */
export function characteristicValues(characteristic) {
  return (characteristic.characteristicValueSpecification || []).map((v) => v.value).filter((v) => v !== undefined);
}

export function withValues(characteristic, values) {
  return {
    ...characteristic,
    '@type': characteristic['@type'] || 'CharacteristicSpecification',
    valueType: characteristic.valueType || 'string',
    characteristicValueSpecification: values.map((value) => ({
      '@type': 'StringCharacteristicValueSpecification', valueType: 'string', value,
    })),
  };
}

const sameValues = (a, b) => a.length === b.length && a.every((value) => b.includes(value));

/**
 * Splits a stored set into what the table can show and what needs its own row. The table has
 * one choice of organizations for the whole role, so a permission with a different one is kept apart.
 */
export function toForm(set = {}) {
  const grid = {};
  const others = [];
  let organizations = null;
  let scopeSeen = false;
  for (const permission of set.permissionSpecification || []) {
    const row = permission['@type'] !== 'PermissionSpecificationRef' && rowOf(permission);
    const limits = permission.specificationCharacteristic || [];
    const limit = limits.length === 1 && limits[0].name === ORGANIZATION_LIMIT ? characteristicValues(limits[0]) : null;
    let fits = row && levelOf(permission) && !grid[row.function] && (limits.length === 0 || (row.scoped && limit?.length > 0));
    if (fits && row.scoped) {
      if (!scopeSeen) { organizations = limit; scopeSeen = true; }
      else fits = limit === null ? organizations === null : organizations !== null && sameValues(limit, organizations);
    }
    if (fits) grid[row.function] = { ...permission, action: levelOf(permission) };
    else others.push(permission);
  }
  // A role that matches the name is shown blank, so it keeps following the name.
  const involvementRole = set.involvementRole === set.name ? '' : set.involvementRole || '';
  return { name: set.name || '', involvementRole, description: set.description || '', organizations, grid, others };
}

export function setLevel(form, fn, level) {
  const grid = { ...form.grid };
  if (!level) delete grid[fn];
  else grid[fn] = { ...grid[fn], function: fn, action: level };
  return { ...form, grid };
}

export const needsOrganizations = (form) => GRID.some((row) => row.scoped && form.grid[row.function]);

const permissionName = (setName, permission) => `${setName}:${permission.function}:${permission.action}`;

export function validateForm(form) {
  const errors = {};
  if (!form.name.trim()) errors.name = 'Required';
  if (!Object.keys(form.grid).length && !form.others.length) errors.permissions = 'Give the role at least one permission';
  if (needsOrganizations(form) && !form.organizations?.length) {
    errors.organizations = form.organizations ? 'Choose at least one organization' : 'Choose which organizations the role covers';
  }
  form.others.forEach((permission, i) => {
    if (permission['@type'] === 'PermissionSpecificationRef') return;
    if (!permission.function?.trim()) errors[`others.${i}.function`] = 'Required';
    if (!permission.action?.trim()) errors[`others.${i}.action`] = 'Required';
    (permission.specificationCharacteristic || []).forEach((characteristic, j) => {
      if (!characteristic.name?.trim()) errors[`others.${i}.${j}.name`] = 'Required';
      else if (!characteristicValues(characteristic).some((v) => v !== '')) errors[`others.${i}.${j}.values`] = 'Give at least one value';
    });
  });
  return errors;
}

function withoutBlankValues(permission) {
  if (!permission.specificationCharacteristic) return permission;
  return { ...permission, specificationCharacteristic: permission.specificationCharacteristic.map((characteristic) => ({
    ...characteristic,
    characteristicValueSpecification: (characteristic.characteristicValueSpecification || []).filter((v) => v.value !== ''),
  })) };
}

/** The whole set, as the API stores it. */
export function toPayload(form, original) {
  const name = form.name.trim();
  const named = (permission) => {
    const previous = original?.permissionSpecification?.find((p) => p.name === permission.name);
    // Keep a name someone chose. Refresh one that was generated from the old name or level.
    const generated = previous && previous.name === permissionName(original.name, previous);
    return permission.name && !generated ? permission.name : permissionName(name, permission);
  };
  const fromTable = GRID.filter((row) => form.grid[row.function]).map((row) => {
    const permission = form.grid[row.function];
    const result = { '@type': 'PermissionSpecification', ...permission, name: named(permission) };
    if (row.scoped) {
      const limit = permission.specificationCharacteristic?.[0];
      const unchanged = limit && sameValues(characteristicValues(limit), form.organizations);
      result.specificationCharacteristic = [unchanged ? limit : withValues({ ...limit, name: ORGANIZATION_LIMIT }, form.organizations)];
    }
    return result;
  });
  const others = form.others.map((permission) => (
    permission['@type'] === 'PermissionSpecificationRef' ? permission
      : withoutBlankValues({ '@type': 'PermissionSpecification', ...permission, name: named(permission) })));
  const payload = {
    '@type': 'PermissionSpecificationSet',
    '@baseType': 'PermissionSpecificationSet',
    name,
    // The Canvas examples use one value for both, so a blank role follows the name.
    involvementRole: form.involvementRole.trim() || name,
    permissionSpecification: [...fromTable, ...others],
  };
  if (form.description.trim()) payload.description = form.description.trim();
  return payload;
}

const canonical = (value) => JSON.stringify(value, (_, v) => (
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** Only what changed. "@type" is always sent because the API requires it. */
export function toPatch(form, original) {
  const next = { description: '', ...toPayload(form, original) };
  const patch = { '@type': original['@type'] || next['@type'] };
  for (const key of ['name', 'involvementRole', 'description']) {
    if (next[key] !== (original[key] || '')) patch[key] = next[key];
  }
  const sorted = (list) => (list || []).map(canonical).sort().join();
  if (sorted(next.permissionSpecification) !== sorted(original.permissionSpecification)) {
    patch.permissionSpecification = next.permissionSpecification;
  }
  return patch;
}
