import fs from 'node:fs';
import { expect, test } from 'vitest';
import config from '../ui.config.json';
import { ABOUT, attributeTopic, topicOf } from '../web/src/aboutTopics.js';
import { LINKABLE, NAVIGATION, RESOURCES } from '../web/src/resources.js';

test('the authentication topics have the steps of the diagram', () => {
  const steps = ABOUT.flatMap((topic) => topic.steps?.list.map((_, i) => String(topic.steps.first + i)) || []);
  const svg = fs.readFileSync(new URL('../web/public/authentication-diagram.svg', import.meta.url), 'utf8');
  expect(steps).toEqual([...svg.matchAll(/>(\d+)<\/text>/g)].map(([, number]) => number));
  const { width, height } = topicOf('authentication').diagram;
  expect(svg).toContain(`viewBox="0 0 ${width} ${height}"`);
  expect(svg).not.toMatch(/<style|style=/); // the content security policy would block it
});

test('every link leads to a topic', () => {
  const ids = ABOUT.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  const links = [
    ...ABOUT.flatMap(({ see = [], chain = [], resources = [], api = [] }) => [see, chain, resources, api].flat()),
    ...Object.values(config.attributeTopics || {}), ...NAVIGATION.map(({ about }) => about), ...Object.keys(RESOURCES),
  ];
  expect(links.filter((id) => !ids.includes(id))).toEqual([]);
});

test('an attribute with plain text is not explained by a resource with the same name', () => {
  for (const { definition, api } of LINKABLE.map((type) => RESOURCES[type])) {
    const name = `${definition[0].toLowerCase()}${definition.slice(1)}`;
    if (config.attributeTopics?.[name]) continue;
    expect(attributeTopic(name, api)).toBeDefined();
    expect(attributeTopic(name, api, true)).toBeUndefined();
  }
});
