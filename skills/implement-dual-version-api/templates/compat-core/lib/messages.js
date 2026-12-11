'use strict';

// Compatibility errors and warnings.
//
// A "problem" stops the request: {code, path, detail, hint?}
// A "warning" is reported on a successful response: {code, path, detail?}
//
// Codes come from compat.config.json ("codes", keyed without the API prefix) plus the
// codes the rules in use declare. Each code links to its row of the matrix.

const { config, API, PREFIX, allRules } = require('./config');

const MATRIX = config.matrixUrl;

// The codes every API has (rows written by the core, not by a rule)
const CORE_CODES = {
  '400-FILTER-VALUE': { status: 400, reason: `Filter value cannot be converted to the ${API} v5 storage type` },
  '400-V4ONLY-FILTER': { status: 400, reason: `Filter or field on an attribute that ${API} v5 does not have` },
  '409-UNMATCHED': { status: 409, reason: `Update would discard data that only the ${API} v5 API can represent` },
  '422-V4ONLY-ATTR': { status: 422, reason: `Request sets attributes that ${API} v5 cannot store` }
};

function buildCodes() {
  const out = {};
  const add = (suffix, def) => {
    const key = PREFIX + suffix;
    out[key] = Object.assign({}, out[key] || {}, def);
  };
  Object.entries(CORE_CODES).forEach(([s, d]) => add(s, d));
  allRules().forEach(rule => Object.entries(rule.codes || {}).forEach(([s, d]) => add(s, d)));
  Object.entries(config.codes || {}).forEach(([s, d]) => add(s, d));   // rows and wording from the matrix
  return Object.fromEntries(Object.keys(out).sort().map(k => [k, Object.assign({ status: Number(k.slice(PREFIX.length, PREFIX.length + 3)) }, out[k])]));
}

let codes;
// Built on first use: the rules module is loaded lazily
function CODES() { return codes || (codes = buildCodes()); }

// What to do instead, for each v4-only attribute (from the matrix review decisions)
const V4ONLY_HINTS = (config.v4OnlyHints || []).map(([re, hint]) => [new RegExp(re), hint]);

function v4OnlyHint(path) {
  const found = V4ONLY_HINTS.find(([re]) => re.test(path));
  return found ? found[1] : `${API} v5 has no equivalent attribute`;
}

function statusOf(c) { return CODES()[c] ? CODES()[c].status : 422; }

// One TMF Error for all problems of a request. ctx: {resource, id, operation, v5Path}
function toTmfError(problems, ctx) {
  const sorted = problems.slice().sort((a, b) => statusOf(a.code) - statusOf(b.code));
  // The most specific status wins: 409 over 422 over 400
  const order = [409, 422, 400];
  const status = order.find(s => problems.some(p => statusOf(p.code) === s)) || 422;
  const main = problems.find(p => statusOf(p.code) === status);
  const target = ctx.id ? `${ctx.resource} ${ctx.id}` : ctx.resource;
  const lines = sorted.map(p => `${p.path}: ${p.detail}${p.hint ? ' (' + p.hint + ')' : ''}`);
  const v5 = ctx.v5Path ? ` Use ${ctx.v5Path} for data that only ${API} v5 can represent.` : '';
  const intro = status === 409
    ? `${target} was not changed: this update through ${API} v4 would delete data that v4 cannot show.`
    : status === 400
      ? `This ${ctx.resource} query cannot be run against ${API} v5 storage.`
      : `${target} cannot be stored: ${problems.length} problem${problems.length > 1 ? 's' : ''} converting it to ${API} v5, the format this component stores.`;
  const def = CODES()[main.code];
  return {
    status,
    body: {
      '@type': 'Error',
      code: main.code,
      status: String(status),
      reason: def ? def.reason : `${API} v4/v5 compatibility problem`,
      message: `${intro} ${lines.join('; ')}.${v5}`,
      referenceError: `${MATRIX}#${def && def.row ? def.row : ''}`
    },
    codes: Array.from(new Set(problems.map(p => p.code)))
  };
}

// Groups warnings by code into X-TMF-Compatibility-Warning header values.
function warningHeaders(warnings, resource, id) {
  const byCode = {};
  for (const w of warnings) (byCode[w.code] = byCode[w.code] || []).push(w.path);
  return Object.keys(byCode).sort().map(c =>
    `${c}; resource=${resource}/${id || '-'}; paths=${Array.from(new Set(byCode[c])).join(',')}; see=${MATRIX}`
  );
}

module.exports = { CODES, MATRIX, toTmfError, warningHeaders, v4OnlyHint };
