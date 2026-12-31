import fs from 'node:fs';
import { expect, test } from 'vitest';
import config from '../ui.config.json';
import { bodySchema, fieldsOf, readDescription, resolve } from '../web/src/schema.js';

// What ui.config.json says has to be true of the APIs, and of the chart.
const apis = config.components.flatMap((component) => component.apis);
const description = ({ key }) => readDescription(JSON.parse(fs.readFileSync(new URL(`../api-docs/${key}.json`, import.meta.url), 'utf8')), key);

test.each(apis.map((api) => [api.key, api]))('%s has a form for everything that can be created or edited', (_, api) => {
  const spec = description(api);
  for (const { type, path, operations, definition, columns, titleField, attributes } of api.resources) {
    // Permission sets have a form of their own
    if (definition === 'PermissionSpecificationSet') continue;
    for (const method of ['POST', 'PATCH'].filter((each) => operations.includes(each))) {
      const schema = bodySchema(spec, path, method);
      expect(schema, `${method} ${type}`).toBeDefined();
      expect(fieldsOf(spec, schema).length, `${method} ${type}`).toBeGreaterThan(0);
    }
    const known = Object.keys(resolve(spec, { $ref: `#/${definition}` }).schema.properties);
    expect([titleField || 'name', ...columns, ...Object.keys(attributes || {})].filter((name) => !known.includes(name) && !(name === 'customer' && known.includes('relatedParty'))), type).toEqual([]);
  }
});

const chart = new URL(`../../../../../charts/${config.name}/templates/component-${config.component}.yaml`, import.meta.url);
test.skipIf(!fs.existsSync(chart))('the chart declares the same dependent APIs', () => {
  const declared = [...fs.readFileSync(chart, 'utf8').matchAll(/- name: (\S+)\n\s+id: (\S+)\n(?:.*\n){3}\s+- url: "(.*)"/g)].map((match) => match.slice(1));
  expect(declared.toSorted()).toEqual(apis.map(({ dependencyName, id, specification }) => [dependencyName, id, specification]).toSorted());
});
