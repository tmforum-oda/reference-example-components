'use strict';

// href handling (matrix kind "href"). Stored hrefs to this component's own resources
// are version-neutral: /<resourceKey>/<id>. Each API builds its own absolute href at
// response time.

const { config } = require('./config');
const { RESOURCES } = require('./model');

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SEGMENT_TO_KEY = {};
for (const [key, r] of Object.entries(RESOURCES)) {
  SEGMENT_TO_KEY[r.v4Segment] = key;
  if (!r.subtypeOf) SEGMENT_TO_KEY[r.v5Segment] = key;   // a subtype shares its base's v5 path
}
const SEGMENTS = Object.keys(SEGMENT_TO_KEY).map(esc).join('|');
const BASES = [config.basePaths.v4, config.basePaths.v5].map(b => esc(b.replace(/\/+$/, ''))).join('|');
const VERSIONED = new RegExp(`(?:${BASES})/(${SEGMENTS})/([^/?#]+)/?$`);
const NEUTRAL = new RegExp(`^/(${Object.keys(RESOURCES).map(esc).join('|')})/([^/?#]+)$`);
const HREF_KEYS = config.hrefKeys || ['href'];

// Turns a v4 or v5 href to one of this component's resources into /<key>/<id>.
// Hrefs to other systems, or to another component instance, are left unchanged.
function normaliseHref(href, componentName) {
  if (typeof href !== 'string') return href;
  if (NEUTRAL.test(href)) return href;
  const m = VERSIONED.exec(href);
  if (!m) return href;
  if (componentName && href.indexOf('/' + componentName + '/') < 0) return href;
  return `/${SEGMENT_TO_KEY[m[1]]}/${m[2]}`;
}

// Builds the href a client of `version` should see. baseUrl is that API's base,
// e.g. https://host/<release>-<component>/tmf-api/<apiName>/v4
function buildHref(stored, version, baseUrl) {
  if (typeof stored !== 'string') return stored;
  const m = NEUTRAL.exec(stored);
  if (!m) return stored;
  const r = RESOURCES[m[1]];
  const segment = version === 'v4' ? r.v4Segment : r.v5Segment;
  return `${baseUrl.replace(/\/+$/, '')}/${segment}/${m[2]}`;
}

// Applies fn to every href-like property in a document, in place.
function mapHrefs(doc, fn) {
  if (Array.isArray(doc)) { doc.forEach(d => mapHrefs(d, fn)); return doc; }
  if (!doc || typeof doc !== 'object') return doc;
  for (const k of Object.keys(doc)) {
    if (HREF_KEYS.indexOf(k) >= 0 && typeof doc[k] === 'string') doc[k] = fn(doc[k]);
    else if (doc[k] && typeof doc[k] === 'object') mapHrefs(doc[k], fn);
  }
  return doc;
}

// The base URL of the v4 API when the caller does not give one
function defaultV4Base(componentName) {
  return `/${componentName || config.defaultComponentName}${config.basePaths.v4.replace(/\/+$/, '')}`;
}

module.exports = { normaliseHref, buildHref, mapHrefs, defaultV4Base, SEGMENT_TO_KEY };
