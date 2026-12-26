'use strict';

// The shared rule library. Each builder returns a rule for one matrix row (or one
// common v5 pattern); rules/index.js of an API lists them per resource, in order.
//
// A rule is an object with any of these hooks (rc: see translate.ruleContext):
//
//   toV5(doc, rc)         v4 write, before the shape walk
//   toV4Before(doc, rc)   v5 read, before the walk (rules that hide entries from it)
//   toV4(doc, rc)         v5 read, after the walk
//   topV5Key(key)         PATCH: the top-level v5 attribute a v4 attribute becomes
//   mapSegment({i, seg, v4Name, resource})  filters: v5 path parts for one v4 segment
//   filterValue(attr, value)                filters: the v5 value of a v4 filter value
//   preserve(concrete, stored, fresh, v5Name)  PATCH: keep v5-only details of a matched entry
//   codes                  {'422-X': {reason}} the codes the rule reports
//
// Locations (`at`) are described in ./path.js.

const { forEachAt, getEither, has } = require('./path');
const { forBase, toIntegerRange } = require('./charValue');
const { clone, resolveV5 } = require('../model');

const REF_KEYS = ['id', 'href', '@type', '@baseType', '@schemaLocation', '@referredType'];

// ---------------------------------------------------------------------------
// resource-rename: the v5 resource has another @type; v4's is kept as @baseType

function rootType({ v5Type, v4Type, baseType = true }) {
  return {
    kind: 'resource-rename',
    toV5(doc) {
      if (doc['@type'] === undefined || doc['@type'] === v4Type) {
        doc['@type'] = v5Type;
        if (baseType && doc['@baseType'] === undefined) doc['@baseType'] = v4Type;
      }
    },
    toV4(doc) {
      if (doc['@type'] === v5Type) doc['@type'] = v4Type;
      if (baseType && doc['@baseType'] === v4Type) delete doc['@baseType'];
    },
    filterValue(attr, value) {
      return attr === '@type' && value === v4Type ? v5Type : value;
    }
  };
}

// ---------------------------------------------------------------------------
// rename: the same attribute under another name, at a location

function rename({ at = '', v4, v5 }) {
  return {
    kind: 'rename',
    toV5(doc) {
      forEachAt(doc, at, node => {
        if (node[v4] !== undefined) { node[v5] = node[v4]; delete node[v4]; }
      });
    },
    toV4(doc) {
      forEachAt(doc, at, node => {
        if (node[v5] !== undefined) { node[v4] = node[v5]; delete node[v5]; }
      });
    }
  };
}

// ---------------------------------------------------------------------------
// v5 requires an id that v4 does not have (internal; hidden from v4 by silentV5Only)

function ensureId({ at }) {
  return {
    kind: 'v5-only-attr',
    toV5(doc, rc) {
      forEachAt(doc, at, node => { if (node.id === undefined) node.id = rc.newId(); });
    }
  };
}

// ---------------------------------------------------------------------------
// id-to-ref: v4 `xId` (a string) is v5 `x` (a Ref), at the top of the resource

function idToRef({ v4Attr, v5Attr, refType, hrefResource, label }) {
  return {
    kind: 'id-to-ref',
    toV5(doc) {
      if (doc[v4Attr] === undefined) return;
      const id = doc[v4Attr];
      if (id === null || id === '') doc[v5Attr] = id;
      else {
        const ref = { '@type': refType, id };
        if (hrefResource) ref.href = `/${hrefResource}/${id}`;
        doc[v5Attr] = ref;
      }
      delete doc[v4Attr];
    },
    toV4(doc, rc) {
      if (doc[v5Attr] === undefined) return;
      const ref = doc[v5Attr];
      if (ref && typeof ref === 'object') {
        Object.keys(ref).forEach(k => {
          if (REF_KEYS.indexOf(k) < 0) {
            rc.out.warnings.push({ code: 'W-V5ONLY-ATTR', path: `${v4Attr}.${k}`, detail: `${rc.api} v4 refers to the ${label || v5Attr} by id only` });
          }
        });
      }
      doc[v4Attr] = ref && typeof ref === 'object' ? ref.id : ref;
      delete doc[v5Attr];
    },
    topV5Key(key) { return key === v4Attr ? v5Attr : undefined; },
    mapSegment({ i, seg }) { return i === 0 && seg === v4Attr ? [v5Attr, 'id'] : undefined; }
  };
}

// ---------------------------------------------------------------------------
// common.relatedParty (RP): v4 RelatedParty {id, name, role, @referredType} is v5
// {role, partyOrPartyRole: PartyRef | PartyRoleRef}

function relatedParty({ attr = 'relatedParty', v4Schema = 'RelatedParty', wrapper = 'RelatedPartyRefOrPartyRoleRef', inner = 'partyOrPartyRole', roleKeys = ['partyId', 'partyName'] } = {}) {
  const FLAT_KEYS = ['id', 'href', 'name', '@referredType'];
  return {
    kind: 'common-pattern', pattern: 'common.relatedParty',
    toV5(doc) {
      const list = doc[attr];
      if (!Array.isArray(list)) return;
      doc[attr] = list.map(rp => {
        if (!rp || typeof rp !== 'object' || rp[inner]) return rp;   // already v5
        const referred = rp['@referredType'];
        const isRole = rp['@type'] === 'PartyRoleRef' || (typeof referred === 'string' && /role$/i.test(referred));
        const ref = { '@type': isRole ? 'PartyRoleRef' : 'PartyRef' };
        ['id', 'href', 'name', '@referredType', '@schemaLocation', '@baseType'].forEach(k => { if (rp[k] !== undefined) ref[k] = rp[k]; });
        const w = { '@type': wrapper, [inner]: ref };
        if (rp.role !== undefined) w.role = rp.role;
        return w;
      });
    },
    toV4(doc, rc) {
      const list = doc[attr];
      if (!Array.isArray(list)) return;
      doc[attr] = list.map((rp, i) => {
        if (!rp || typeof rp !== 'object' || !rp[inner]) return rp;
        const ref = rp[inner];
        const flat = {};
        ['id', 'href', 'name', '@schemaLocation', '@baseType'].forEach(k => { if (ref[k] !== undefined) flat[k] = ref[k]; });
        if (rp.role !== undefined) flat.role = rp.role;
        flat['@referredType'] = ref['@referredType'] || (typeof ref['@type'] === 'string' ? ref['@type'].replace(/Ref$/, '') : 'Party');
        roleKeys.forEach(k => {
          if (ref[k] !== undefined) rc.out.warnings.push({ code: 'W-PARTYROLE', path: `${attr}[${i}].${inner}.${k}` });
        });
        return flat;
      });
    },
    mapSegment({ seg, v4Name }) {
      return v4Name === v4Schema && FLAT_KEYS.indexOf(seg) >= 0 ? [inner, seg] : undefined;
    },
    preserve(concrete, stored, fresh) {
      if (concrete !== wrapper) return undefined;
      const result = clone(fresh);
      const s = stored[inner] || {};
      const f = result[inner] || {};
      if (s.id === f.id) {
        roleKeys.forEach(k => { if (s[k] !== undefined && f[k] === undefined) f[k] = s[k]; });
        if (s['@type'] === 'PartyRoleRef' && roleKeys.some(k => s[k] !== undefined)) f['@type'] = 'PartyRoleRef';
        result[inner] = f;
      }
      return result;
    }
  };
}

// ---------------------------------------------------------------------------
// common.relatedEntityWrapper (RW): v4 flat ref with `role` is v5 {role, <inner>: ref}

function relatedEntityWrapper({ attr, wrapper, inner, refType, v4Schema }) {
  const KEYS = ['id', 'href', 'name', '@referredType', '@schemaLocation', '@baseType'];
  return {
    kind: 'common-pattern', pattern: 'common.relatedEntityWrapper',
    toV5(doc) {
      const list = doc[attr];
      if (!Array.isArray(list)) return;
      doc[attr] = list.map(r => {
        if (!r || typeof r !== 'object' || r[inner]) return r;
        const ref = { '@type': r['@type'] && r['@type'] !== wrapper ? r['@type'] : refType };
        KEYS.forEach(k => { if (r[k] !== undefined) ref[k] = r[k]; });
        const w = { '@type': wrapper, [inner]: ref };
        if (r.role !== undefined) w.role = r.role;
        return w;
      });
    },
    toV4(doc) {
      const list = doc[attr];
      if (!Array.isArray(list)) return;
      doc[attr] = list.map(r => {
        if (!r || typeof r !== 'object' || !r[inner]) return r;
        const flat = {};
        KEYS.forEach(k => { if (r[inner][k] !== undefined) flat[k] = r[inner][k]; });
        if (r.role !== undefined) flat.role = r.role;
        return flat;
      });
    },
    mapSegment({ seg, v4Name }) {
      return v4Schema && v4Name === v4Schema && KEYS.indexOf(seg) >= 0 ? [inner, seg] : undefined;
    }
  };
}

// ---------------------------------------------------------------------------
// common.attachment (AT): v4 AttachmentRefOrValue is v5 oneOf [Attachment, AttachmentRef]

function attachment({ at = 'attachment[]', value = 'Attachment', ref = 'AttachmentRef', valueKeys = ['content', 'url', 'mimeType', 'attachmentType', 'size'] } = {}) {
  return {
    kind: 'common-pattern', pattern: 'common.attachment',
    codes: { '422-ATTACHMENT-AMBIGUOUS': { reason: 'Attachment is neither a reference nor a value' } },
    toV5(doc, rc) {
      forEachAt(doc, at, (a, path) => {
        if (a['@type'] === value || a['@type'] === ref) return;
        if (valueKeys.some(k => a[k] !== undefined)) a['@type'] = value;
        else if (a.id !== undefined) a['@type'] = ref;
        else rc.out.problems.push({ code: rc.code('422-ATTACHMENT-AMBIGUOUS'), path, detail: `has no id (for a reference) and none of ${valueKeys.slice(0, -1).join(', ')} or ${valueKeys[valueKeys.length - 1]} (for a value)`, hint: 'add an id to refer to an existing attachment, or url and mimeType to describe one' });
      });
    }
  };
}

// ---------------------------------------------------------------------------
// common.contactMedium (CM): v4 ContactMedium {mediumType, characteristic} is v5 one of
// the ContactMedium subtypes, picked by @type, with the characteristic's attributes in
// the subtype itself. `types` maps each subtype to the v4 mediumType it reads back as,
// the other mediumType values it accepts on write, and its attributes.

const CONTACT_MEDIUM_TYPES = {
  EmailContactMedium: { mediumType: 'email', also: ['e-mail', 'emailaddress'], attrs: ['emailAddress'] },
  PhoneContactMedium: { mediumType: 'phone', also: ['mobile', 'telephone', 'tel', 'phonenumber', 'cell'], attrs: ['phoneNumber'] },
  FaxContactMedium: { mediumType: 'fax', also: ['faxnumber'], attrs: ['faxNumber'] },
  GeographicAddressContactMedium: { mediumType: 'postal', also: ['postaladdress', 'address', 'geographicaddress'], attrs: ['city', 'country', 'postCode', 'stateOrProvince', 'street1', 'street2'] },
  SocialContactMedium: { mediumType: 'social', also: ['socialnetwork', 'socialnetworkid'], attrs: ['socialNetworkId'] }
};

function contactMedium({ at = 'contactMedium[]', types = CONTACT_MEDIUM_TYPES, shared = ['contactType'] } = {}) {
  const byMedium = {};
  for (const [t, d] of Object.entries(types)) [d.mediumType].concat(d.also || []).forEach(m => { byMedium[m.toLowerCase()] = t; });
  const META = ['@type', '@baseType', '@schemaLocation'];
  return {
    kind: 'common-pattern', pattern: 'common.contactMedium',
    codes: { '422-CONTACTMEDIUM-TYPE': { reason: 'Contact medium does not fit one ContactMedium subtype' } },
    toV5(doc, rc) {
      forEachAt(doc, at, (cm, path) => {
        if (cm.mediumType === undefined && cm.characteristic === undefined && types[cm['@type']]) return;  // already v5
        const ch = cm.characteristic && typeof cm.characteristic === 'object' ? cm.characteristic : {};
        const present = Object.keys(types).filter(t => types[t].attrs.some(a => ch[a] !== undefined));
        const named = typeof cm.mediumType === 'string' ? byMedium[cm.mediumType.trim().toLowerCase()] : undefined;
        let type = named;
        if (!type && present.length === 1) type = present[0];
        const wrong = type ? present.filter(t => t !== type) : present;
        if (!type || wrong.length) {
          const has = wrong.map(t => types[t].attrs.filter(a => ch[a] !== undefined).join(', ')).join('; ');
          rc.out.problems.push({
            code: rc.code('422-CONTACTMEDIUM-TYPE'), path,
            detail: !type
              ? `mediumType ${JSON.stringify(cm.mediumType)} names no ${rc.api} v5 contact medium, and characteristic ${present.length ? 'has attributes of ' + present.join(' and ') : 'has none of their attributes'}`
              : `mediumType ${JSON.stringify(cm.mediumType)} is ${type}, but characteristic also has ${has}`,
            hint: `use mediumType ${Object.values(types).map(d => d.mediumType).join(', ')}, with only that medium's attributes in characteristic`
          });
          rc.reported.add(cm);
          return;
        }
        if (cm.mediumType !== undefined && cm.mediumType !== types[type].mediumType) {
          rc.out.warnings.push({ code: 'W-CONTACTMEDIUM-TYPE', path: `${path}.mediumType`, detail: `${JSON.stringify(cm.mediumType)} is stored as ${type} and reads back as ${JSON.stringify(types[type].mediumType)}` });
        }
        for (const [k, v] of Object.entries(ch)) if (META.indexOf(k) < 0) cm[k] = v;
        delete cm.mediumType;
        delete cm.characteristic;
        cm['@type'] = type;
      });
    },
    toV4Before(doc, rc) {
      forEachAt(doc, at, cm => {
        const d = types[cm['@type']];
        if (!d) return;
        const ch = {};
        for (const k of d.attrs.concat(shared)) if (cm[k] !== undefined) { ch[k] = cm[k]; delete cm[k]; }
        cm.mediumType = d.mediumType;
        if (Object.keys(ch).length) cm.characteristic = ch;
      });
    }
  };
}

// ---------------------------------------------------------------------------
// common.characteristicValue (CV): v5 picks a value subtype by @type; v4 has `value`
// and valueType. `at` is the parent (which has valueType), `attr` the value list.
// `range` attributes are v4 strings and v5 integers.

function characteristicValues({ at, attr, base, range = [] }) {
  const cv = forBase(base);
  const v4Attr = attr.split('|')[0];
  return {
    kind: 'common-pattern', pattern: 'common.characteristicValue',
    codes: Object.assign(
      { '422-CHARVALUE-TYPE': { reason: 'Characteristic value does not fit its type' } },
      range.length ? { '422-RANGE-NOT-INTEGER': { reason: 'Characteristic value range is not an integer' } } : {}
    ),
    toV5(doc, rc) {
      forEachAt(doc, at, (parent, ppath) => {
        const values = getEither(parent, attr);
        if (!Array.isArray(values)) return;
        const path = `${ppath}.${v4Attr}`;
        values.forEach((cvs, i) => {
          if (!cvs || typeof cvs !== 'object') return;
          const p = `${path}[${i}]`;
          const t = cv.inferV5Type(cvs, parent.valueType);
          if (t.error) {
            rc.out.problems.push({ code: rc.code('422-CHARVALUE-TYPE'), path: p, detail: t.error, hint: `${rc.api} v5 types each value with its @type, for example String${base}; set valueType to match the value` });
            rc.reported.add(cvs);
          } else {
            if (t.replaced) rc.out.warnings.push({ code: 'W-CHARVALUE-TYPE', path: `${p}.@type`, detail: `${t.replaced} stored as ${t.type}` });
            cvs['@type'] = t.type;
          }
          range.forEach(k => {
            if (cvs[k] === undefined) return;
            const r = toIntegerRange(cvs[k]);
            if (r.error) {
              rc.out.problems.push({ code: rc.code('422-RANGE-NOT-INTEGER'), path: `${p}.${k}`, detail: r.error, hint: `${rc.api} v5 stores range limits as integers; put the unit in unitOfMeasure` });
            } else {
              cvs[k] = r.value;
            }
          });
        });
      });
    },
    toV4(doc) {
      if (!range.length) return;
      forEachAt(doc, at, parent => {
        const values = getEither(parent, attr);
        if (!Array.isArray(values)) return;
        values.forEach(cvs => {
          if (!cvs || typeof cvs !== 'object') return;
          range.forEach(k => { if (typeof cvs[k] === 'number') cvs[k] = String(cvs[k]); });
        });
      });
    }
  };
}

// ---------------------------------------------------------------------------
// oneOf-by-content: v5 allows a value or a ref where v4 has only the ref. A v4 read
// shows a value with an id as a ref (with a warning), and leaves one without an id
// out (a v4 PATCH of the attribute is then refused, 409).

function embeddedRefs({ attr, valueType, refType, refKeys = ['id', 'href', 'name'], keep = ['name', 'version'], warning }) {
  return {
    kind: 'oneOf-by-content',
    toV5(doc) {
      const list = doc[attr];
      if (!Array.isArray(list)) return;
      list.forEach(p => { if (p && typeof p === 'object' && p['@type'] === undefined) p['@type'] = refType; });
    },
    toV4Before(doc, rc) {
      const list = doc[attr];
      if (!Array.isArray(list)) return;
      const kept = [];
      list.forEach((p, i) => {
        if (!p || typeof p !== 'object' || p['@type'] !== valueType) { kept.push(p); return; }
        if (p.id !== undefined) {
          const ref = { '@type': refType };
          refKeys.forEach(k => { if (p[k] !== undefined) ref[k] = p[k]; });
          kept.push(ref);
          rc.out.warnings.push({ code: warning, path: `${attr}[${i}]`, detail: 'embedded value shown as a reference' });
        } else {
          rc.out.warnings.push({ code: warning, path: `${attr}[${i}]`, detail: 'embedded value without id left out' });
          rc.out.omitted.push(attr);
        }
      });
      doc[attr] = kept;
    },
    preserve(concrete, stored, fresh, v5Name) {
      if (concrete !== refType || resolveV5(v5Name, stored) !== valueType) return undefined;
      const kept = clone(stored);
      keep.forEach(k => { if (fresh[k] !== undefined) kept[k] = clone(fresh[k]); });
      return kept;
    }
  };
}

// ---------------------------------------------------------------------------
// type-change: a primitive changed type (number -> integer, string -> integer, ...)

function typeChange({ at = '', attr, v4, v5, codeSuffix = '422-TYPE' }) {
  const toV5Value = v => {
    if (v === undefined || v === null) return { value: v };
    if (v5 === 'integer') {
      if (Number.isInteger(v)) return { value: v };
      if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return { value: parseInt(v.trim(), 10) };
      return { error: `${JSON.stringify(v)} is not an integer` };
    }
    if (v5 === 'number') {
      if (typeof v === 'number') return { value: v };
      if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return { value: Number(v) };
      return { error: `${JSON.stringify(v)} is not a number` };
    }
    if (v5 === 'string') return { value: String(v) };
    return { value: v };
  };
  return {
    kind: 'type-change',
    codes: { [codeSuffix]: { reason: `Value does not convert to the v5 type (${v4} to ${v5})` } },
    toV5(doc, rc) {
      forEachAt(doc, at, (node, path) => {
        if (node[attr] === undefined) return;
        const r = toV5Value(node[attr]);
        if (r.error) rc.out.problems.push({ code: rc.code(codeSuffix), path: path ? `${path}.${attr}` : attr, detail: `${r.error}; ${rc.api} v5 stores it as ${v5 === 'integer' ? 'an' : 'a'} ${v5}` });
        else node[attr] = r.value;
      });
    },
    toV4(doc) {
      if (v4 !== 'string') return;
      forEachAt(doc, at, node => { if (node[attr] !== undefined && node[attr] !== null) node[attr] = String(node[attr]); });
    }
  };
}

// ---------------------------------------------------------------------------
// A row no builder writes: throws until a person replaces it with a rule (the
// generated test for the row fails until then)

function handWritten({ row, kind, todo, v4Path, v5Path }) {
  const fail = () => { throw new Error(`TODO(handWritten) matrix row ${row} (${kind}): ${todo}`); };
  // Only documents that have data at the row's attribute fail; the rest translate
  const at = (p, doc) => (p ? p.split(',').some(x => has(doc, x.trim())) : true);
  return {
    kind, handWritten: row,
    toV5(doc) { if (at(v4Path, doc)) fail(); },
    toV4(doc) { if (at(v5Path, doc)) fail(); }
  };
}

module.exports = {
  handWritten, rootType, rename, ensureId, idToRef, relatedParty, relatedEntityWrapper,
  attachment, contactMedium, characteristicValues, embeddedRefs, typeChange, forEachAt, CONTACT_MEDIUM_TYPES
};
