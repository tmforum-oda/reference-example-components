#!/usr/bin/env node
// Architecture diagram of a dual-version chart, with one row per specification[] entry.
//
//   node diagram.mjs --chart charts/<Component> [--out charts/<Component>/<Component>-architecture.svg]
//                    [--set k=v]... [--values f.yaml]... [--release r1] [--include none|security,management]
//
// The generate-component-svg-diagram skill (tm-forum-oda-consumer plugin) reads
// implementation, path and apiType from an exposed API itself. With dual running they sit
// on each specification[] entry, so this wrapper renders the chart with the plugin's own
// modules after splitting each exposed API with several entries into one API per entry
// (<name>-v4, <name>-v5), and copying a single entry's fields up. Until the plugin does
// this itself (upstream request), use this instead of render.mjs --chart.
//
// The plugin is found from DIAGRAM_PLUGIN_SCRIPTS, or under ~/.claude/plugins.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function pluginScripts() {
  if (process.env.DIAGRAM_PLUGIN_SCRIPTS) return process.env.DIAGRAM_PLUGIN_SCRIPTS;
  const root = path.join(os.homedir(), '.claude', 'plugins');
  const found = [];
  (function walk(dir, depth) {
    if (depth > 8 || !fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === 'node_modules') continue;
      const p = path.join(dir, e.name);
      if (p.endsWith(path.join('generate-component-svg-diagram', 'scripts')) && fs.existsSync(path.join(p, 'model.mjs')) && fs.existsSync(path.join(p, 'node_modules'))) found.push(p);
      else walk(p, depth + 1);
    }
  })(root, 0);
  if (!found.length) throw new Error('generate-component-svg-diagram not found with its node_modules: install the tm-forum-oda-consumer plugin (and npm install in its scripts folder) or set DIAGRAM_PLUGIN_SCRIPTS');
  return found.sort().pop();
}

const FIELDS = ['implementation', 'apiType', 'path', 'developerUI', 'port'];
const major = v => (/^v?(\d+)/.exec(String(v || '')) || [])[1];

// One exposed API per specification[] entry
// catalog: TMF id -> readable name (the plugin's apiNameCatalog). The plugin keys rows by TMF
// id, so each version gets its own key ("TMF620 v5") and a label naming the version.
export function splitBySpecification(component, catalog) {
  for (const fn of ['coreFunction', 'managementFunction', 'securityFunction']) {
    const f = component.spec && component.spec[fn];
    if (!f || !Array.isArray(f.exposedAPIs)) continue;
    f.exposedAPIs = f.exposedAPIs.flatMap(api => {
      const specs = Array.isArray(api.specification) ? api.specification : [];
      const withFields = specs.filter(s => s && FIELDS.some(k => s[k] !== undefined));
      if (!withFields.length) return [api];
      if (specs.length === 1) {
        const up = Object.assign({}, api);
        FIELDS.forEach(k => { if (up[k] === undefined && specs[0][k] !== undefined) up[k] = specs[0][k]; });
        return [up];
      }
      return specs.map(s => {
        const v = `v${major(s.version) || specs.indexOf(s) + 1}`;
        const raw = String((catalog && catalog.get(api.id)) || api.name).replace(/-api$/i, '').replace(/[-_]+/g, ' ');
        const readable = raw.split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
        const one = Object.assign({}, api, { name: `${api.name}-${v}`, specification: [s] });
        if (api.id) Object.assign(one, { id: `${api.id} ${v}`, label: `${api.id} ${readable} ${v}` });
        FIELDS.forEach(k => { if (s[k] !== undefined) one[k] = s[k]; });
        return one;
      });
    });
  }
  return component;
}

function parseArgs(argv) {
  const o = { set: [], values: [], release: 'r1', include: ['management', 'security'] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--chart') o.chart = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--set') o.set.push(argv[++i]);
    else if (a === '--values' || a === '-f') o.values.push(argv[++i]);
    else if (a === '--release') o.release = argv[++i];
    else if (a === '--include') o.include = argv[++i].split(',').map(s => s.trim()).filter(s => s && s !== 'none');
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.chart) throw new Error('usage: node diagram.mjs --chart <dir> [--out file.svg] [--set k=v]... [--values f]... [--release r1] [--include ...]');
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const dir = pluginScripts();
  const model = await import(pathToFileURL(path.join(dir, 'model.mjs')).href);
  const layout = await import(pathToFileURL(path.join(dir, 'layout.mjs')).href);
  const { chart, docs } = model.helmTemplate(o.chart, o);
  const comp = docs.find(d => d.kind === 'Component');
  if (!comp) throw new Error(`chart ${chart.name} renders no 'kind: Component' document`);
  const componentsDir = model.DEFAULT_COMPONENTS_DIR;
  splitBySpecification(comp, model.apiNameCatalog(componentsDir));
  const m = model.buildModel(comp, {
    include: o.include, componentsDir, kind: 'implementation',
    source: `Helm chart ${chart.name} v${chart.version}`,
    sourceDetail: `helm template ${o.release} ${[...o.set.map(x => `--set ${x}`), ...o.values.map(v => `-f ${v}`)].join(' ') || '(default values)'}`
  });
  m.internals = model.buildInternals(docs, o.release, m, model.apiNameCatalog(componentsDir));
  const out = o.out || path.join(o.chart, `${chart.name}-architecture.svg`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, layout.renderSvg(m), 'utf8');
  console.log(`wrote ${out} (exposed ${m.exposed.length}, dependent ${m.dependent.length})`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
