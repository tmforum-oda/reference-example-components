#!/usr/bin/env node
'use strict';

// Can the v4 API still store every example payload? (implement-dual-version-api)
//
//   node scripts/check-examples.js <folder or file> ...
//
// Example payloads written for the v4 API before it stored v5 (an MCP server's
// example_payloads/, Postman bodies, seed data) can carry v4-only attributes, which the
// v4 API now refuses with 422. Each JSON file is matched to a resource by its name
// (productOfferingPrice.json, ProductOfferingPrice.json or productOfferingPrice-1.json)
// and translated as a v4 create would be. Prints every problem with its matrix code.
// Exit 1 if any example is refused: take those attributes out of the example (and out
// of any tool description that offers them), then bump that image's version.

const fs = require('fs');
const path = require('path');
const compat = require('..');

const ctx = { componentName: compat.CONFIG.defaultComponentName };
const byName = {};
Object.keys(compat.RESOURCES).forEach(k => {
  const r = compat.RESOURCES[k];
  [k, r.v4Def, r.v4Segment].filter(Boolean).forEach(n => { byName[n.toLowerCase()] = k; });
});

function resourceOf(file) {
  const base = path.basename(file, '.json').toLowerCase();
  return byName[base] || byName[base.replace(/[-_.]?\d+$/, '')];
}

function files(args) {
  return args.flatMap(a => fs.statSync(a).isDirectory()
    ? fs.readdirSync(a).filter(f => f.endsWith('.json')).sort().map(f => path.join(a, f))
    : [a]);
}

function main(args) {
  if (!args.length) {
    console.error('usage: node scripts/check-examples.js <folder or file> ...');
    return 2;
  }
  let refused = 0, checked = 0;
  for (const file of files(args)) {
    const resource = resourceOf(file);
    if (!resource) { console.log(`skipped  ${file}: not named after a ${compat.API} resource`); continue; }
    const body = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [i, payload] of (Array.isArray(body) ? body : [body]).entries()) {
      checked++;
      const r = compat.v4ToV5(resource, payload, ctx);
      const where = Array.isArray(body) ? `${file}[${i}]` : file;
      if (r.problems.length) {
        refused++;
        console.log(`REFUSED  ${where} (${resource}):`);
        r.problems.forEach(p => console.log(`  ${p.path}: ${p.code}${p.detail ? ' ' + p.detail : ''}`));
      } else {
        console.log(`ok       ${where} (${resource})`);
      }
    }
  }
  console.log(`${checked} example(s) checked, ${refused} refused by the ${compat.API} v4 API`);
  return refused ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main, resourceOf };
