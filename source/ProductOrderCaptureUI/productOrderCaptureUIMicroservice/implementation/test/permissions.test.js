import { describe as group, expect, test, vi } from 'vitest';
import { GRID, characteristicValues, ownersOf, setLevel, toForm, toPatch, toPayload, validateForm } from '../web/src/permissions.js';

vi.mock('../ui.config.json', async () => ({ default: (await import('./fixture.js')).CONFIG }));

const filled = (organizations = ['*']) => ({ ...setLevel(setLevel({ ...toForm(), name: 'viewer' }, 'ServiceCatalog', 'Read'), 'ImportJob', 'ReadWrite'), organizations });
const limitsOf = (permission) => permission.specificationCharacteristic?.map((c) => [c.name, characteristicValues(c)]);

test('covers the resources of the component that has the permission sets, and no others', () => {
  expect(GRID.map((row) => row.type)).toEqual([
    'serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification', 'importJob', 'serviceLevelObjective', 'serviceLevelSpecification']);
});

test('names an owner that some resources only have the id of', () => {
  const party = { id: 'c1', role: 'Owner', '@referredType': 'Organization' };
  expect(ownersOf([{ relatedParty: [party] }, { relatedParty: [{ ...party, name: 'Acme' }] }])).toEqual([{ id: 'c1', name: 'Acme', count: 2 }]);
  expect(ownersOf([{ relatedParty: [party] }])).toEqual([{ id: 'c1', name: 'c1', count: 1 }]);
});

group('toPayload', () => {
  test('limits catalog content to the chosen organizations, and nothing else', () => {
    const { permissionSpecification: [catalog, job], ...set } = toPayload(filled(['c1', 'c2']));
    expect(set).toEqual({ '@type': 'PermissionSpecificationSet', '@baseType': 'PermissionSpecificationSet', name: 'viewer', involvementRole: 'viewer' });
    expect(catalog).toMatchObject({ name: 'viewer:ServiceCatalog:Read', function: 'ServiceCatalog', action: 'Read' });
    expect(limitsOf(catalog)).toEqual([['organizationId', ['c1', 'c2']]]);
    expect(limitsOf(job)).toBeUndefined();
  });
  test('limits service levels to the same organizations', () => {
    const { permissionSpecification } = toPayload(setLevel(filled(['c1']), 'ServiceLevelObjective', 'Read'));
    expect(limitsOf(permissionSpecification.find((p) => p.function === 'ServiceLevelObjective'))).toEqual([['organizationId', ['c1']]]);
  });
  test('writes the characteristic in the form the TMF672 service accepts', () => {
    expect(toPayload(filled()).permissionSpecification[0].specificationCharacteristic).toEqual([{
      '@type': 'CharacteristicSpecification', name: 'organizationId', valueType: 'string',
      characteristicValueSpecification: [{ '@type': 'StringCharacteristicValueSpecification', valueType: 'string', value: '*' }],
    }]);
  });
});

group('validateForm', () => {
  test('needs a deliberate choice of organizations', () => {
    expect(validateForm(filled(null))).toHaveProperty('organizations');
    expect(validateForm(filled([]))).toHaveProperty('organizations');
    expect(validateForm(filled())).toEqual({});
  });
  test('does not ask for organizations when only jobs are granted', () => {
    expect(validateForm(setLevel({ ...toForm(), name: 'a' }, 'ImportJob', 'Read'))).toEqual({});
  });
  test('needs a name and a permission', () => {
    expect(Object.keys(validateForm(toForm()))).toEqual(['name', 'permissions']);
  });
});

group('editing a stored set', () => {
  const stored = { id: '1', ...toPayload(filled(['c1'])) };
  test('round-trips without a change', () => {
    expect(toPatch(toForm(stored), stored)).toEqual({ '@type': 'PermissionSpecificationSet' });
  });
  test('leaves the permission list out when only the description changed', () => {
    expect(toPatch({ ...toForm(stored), description: 'x' }, stored)).toEqual({ '@type': 'PermissionSpecificationSet', description: 'x' });
  });
  test('clears a description', () => {
    expect(toPatch({ ...toForm({ ...stored, description: 'x' }), description: '' }, { ...stored, description: 'x' })).toHaveProperty('description', '');
  });
  test('refreshes generated permission names and keeps chosen ones', () => {
    const custom = { ...stored, permissionSpecification: [stored.permissionSpecification[0], { ...stored.permissionSpecification[1], name: 'Jobs' }] };
    const names = toPayload({ ...toForm(custom), name: 'reader' }, custom).permissionSpecification.map((p) => p.name);
    expect(names).toEqual(['reader:ServiceCatalog:Read', 'Jobs']);
  });
  test('keeps permissions the table cannot show', () => {
    const others = [
      { '@type': 'PermissionSpecification', name: 'canvasRole:read-only', function: 'canvasRole', action: 'all' },
      { '@type': 'PermissionSpecificationRef', id: 'r' },
      { ...stored.permissionSpecification[0], name: 'other scope', function: 'ServiceCategory', specificationCharacteristic: toPayload(filled(['c9'])).permissionSpecification[0].specificationCharacteristic },
    ];
    const set = { ...stored, permissionSpecification: [...stored.permissionSpecification, ...others] };
    expect(toForm(set).others).toEqual(others);
    expect(toPatch(toForm(set), set)).toEqual({ '@type': 'PermissionSpecificationSet' });
  });
  test('keeps a service level permission from before they had a limit apart', () => {
    const old = { '@type': 'PermissionSpecification', name: 'viewer:ServiceLevelObjective:Read', function: 'ServiceLevelObjective', action: 'Read' };
    const form = toForm({ ...stored, permissionSpecification: [...stored.permissionSpecification, old] });
    expect(form.others).toEqual([old]);
    expect(form.organizations).toEqual(['c1']);
  });
  test('does not turn a missing limit into all organizations', () => {
    const { specificationCharacteristic, ...unlimited } = stored.permissionSpecification[0];
    expect(validateForm(toForm({ ...stored, permissionSpecification: [unlimited] }))).toHaveProperty('organizations');
  });
});

test('ownersOf lists each owning organization once, and no other related party', () => {
  const party = (id, role, type = 'Organization') => ({ id, name: id.toUpperCase(), role, '@referredType': type });
  expect(ownersOf([
    { relatedParty: [party('b', 'Owner'), party('s', 'Supplier'), party('p', 'Owner', 'Individual')] },
    { relatedParty: [party('b', 'owner')] },
    { relatedParty: [{ role: 'Owner', partyOrPartyRole: { id: 'a', name: 'A', '@referredType': 'Organization' } }] }, // v5
    {},
  ])).toEqual([{ id: 'a', name: 'A', count: 1 }, { id: 'b', name: 'B', count: 2 }]);
});
