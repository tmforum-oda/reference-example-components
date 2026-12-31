import fs from 'node:fs';
import { expect, test } from 'vitest';
import { ABOUT, ATTRIBUTE_TOPICS, topicOf } from '../web/src/aboutTopics.js';
import { NAVIGATION, RESOURCES } from '../web/src/resources.js';

// The API descriptions of the component's own services, so that the page cannot drift from them.
const source = new URL('../../../../', import.meta.url);
const FILES = {
  TMF633: 'ServiceCatalogManagement/serviceCatalogMicroservice/implementation/api/swagger.yaml',
  TMF657: 'ServiceCatalogManagement/serviceQualityManagementMicroservice/implementation/api/swagger.yaml',
  TMF701: 'ServiceCatalogManagement/processFlowMicroservice/implementation/api/swagger.yaml',
  TMF672: 'ProductCatalog/permissionSpecificationSetMicroservice/implementation/api/TMF672-Roles_And_Permissions-v5.0.0.oas.yaml',
};
const NAMES = { get: 'View', post: 'Create', patch: 'Edit', delete: 'Delete' };

/** The indented block under a line of YAML, without that line. */
function block(yaml, heading) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimEnd() === heading);
  if (start < 0) return '';
  const depth = heading.search(/\S/);
  const end = lines.findIndex((line, i) => i > start && line.trim() && line.search(/\S/) <= depth);
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

/** { resource: Set of operations } for everything except event subscriptions. */
function resourcesOf(yaml) {
  const found = {};
  for (const [, path] of yaml.matchAll(/^ {2}(\/\S*):\s*$/gm)) {
    if (/^\/(hub|listener)\b/.test(path)) continue;
    const name = path.replace(/\/\{\w+\}/g, '/').split('/').filter(Boolean).at(-1);
    found[name] ||= new Set();
    for (const [, method] of block(yaml, `  ${path}:`).matchAll(/^ {4}(get|post|patch|delete):/gm)) found[name].add(NAMES[method]);
  }
  return found;
}

const definitionOf = (type) => RESOURCES[type]?.definition || type[0].toUpperCase() + type.slice(1);

test.each(Object.entries(FILES))('%s: every resource is described, with its operations and real attributes', (api, file) => {
  const yaml = fs.readFileSync(new URL(file, source), 'utf8');
  const resources = resourcesOf(yaml);
  expect(topicOf(api).resources.toSorted()).toEqual(Object.keys(resources).sort());
  for (const [type, operations] of Object.entries(resources)) {
    const topic = topicOf(type);
    expect(topic.api).toBe(api);
    expect(new Set(topic.operations), type).toEqual(operations);
    const definition = block(yaml, `${api === 'TMF672' ? '    ' : '  '}${definitionOf(type)}:`);
    const missing = Object.keys(topic.attributes).filter((name) => !new RegExp(`^ +${name}:`, 'm').test(definition));
    expect(missing, type).toEqual([]);
  }
});

test('the component diagram is the one in the component’s chart', () => {
  const read = (path) => fs.readFileSync(new URL(path, source), 'utf8').replaceAll('\r\n', '\n');
  expect(read('ServiceCatalogUI/serviceCatalogUIMicroservice/implementation/web/public/component-diagram.svg'))
    .toBe(read('../charts/ServiceCatalogManagement/ServiceCatalogManagement-architecture.svg'));
});

test('the authentication topics come before the ideas used throughout, and have the steps of the diagram', () => {
  const groups = [...new Set(ABOUT.map(({ group }) => group))];
  expect(groups[groups.indexOf('Authentication') + 1]).toBe('Ideas used throughout');

  const steps = ABOUT.flatMap((topic) => topic.steps?.list.map((_, i) => String(topic.steps.first + i)) || []);
  const svg = fs.readFileSync(new URL('../web/public/authentication-diagram.svg', import.meta.url), 'utf8');
  expect(steps).toEqual([...svg.matchAll(/>(\d+)<\/text>/g)].map(([, number]) => number));
  const { width, height } = topicOf('authentication').diagram;
  expect(svg).toContain(`viewBox="0 0 ${width} ${height}"`);
  expect(svg).not.toMatch(/<style|style=/); // the content security policy would block it
});

test('roles are only explained with the User Roles and Permissions API', () => {
  // The component still offers TMF669 for backwards compatibility, but new installs should not use it.
  const diagram = fs.readFileSync(new URL('../web/public/component-diagram.svg', import.meta.url), 'utf8');
  for (const text of [JSON.stringify(ABOUT), diagram]) expect(text).not.toMatch(/TMF669|party ?role/i);
});

test('every link leads to a topic', () => {
  const ids = ABOUT.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  const links = [
    ...ABOUT.flatMap(({ see = [], chain = [], resources = [], api = [] }) => [see, chain, resources, api].flat()),
    ...Object.values(ATTRIBUTE_TOPICS), ...NAVIGATION.map(({ about }) => about), ...Object.keys(RESOURCES),
  ];
  expect(links.filter((id) => !ids.includes(id))).toEqual([]);
});
