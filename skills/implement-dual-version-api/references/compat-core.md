# The compat package and writing a hand-written rule

`instantiate.py` copies `templates/compat-core` into `source/<C>/shared/<api>-compat`. The package has these parts:

| Part | Where it comes from | Can you edit it? |
| --- | --- | --- |
| `lib/` | the template, the same for every API | No. Fix the template, so every API gets the fix. |
| `compat.config.json` | `generate_rules.py`, from the reviewed `matrix.json` | Regenerate it from the matrix. |
| `rules/index.js` | `generate_rules.py`: one rule per matrix row that the shape walk doesn't cover | Only the `TODO(handWritten)` stubs. |
| `generated/shapes.json` | `npm run generate`, from the two specifications | No. |
| `test/matrix-rows.test.js` | `generate_rules.py`: one test per row | Change a stub's test, if needed, when you write its rule. |
| `test/events.test.js` | the template | No. |
| `scripts/check-examples.js` | the template | No. Run it on a component's example payloads (`node scripts/check-examples.js <folder>`): it reports every example the v4 API now refuses. |

The package README lists the functions that the v4 and v5 services call.

## How a document is translated

The **shape walk** (`lib/translate.js`) compares the v4 and v5 schemas, attribute by attribute. It handles:
- attributes that are the same in both versions;
- v4-only attributes, which are refused on write;
- v5-only attributes, which are left out on read, with a warning;
- hrefs and `@type`.

**Rules** cover everything else, one matrix row each, in the order they are listed for each resource. A rule is an object with any of these hooks:

| Hook | When it runs |
| --- | --- |
| `toV5(doc, rc)` | v4 write, before the walk |
| `toV4Before(doc, rc)` | v5 read, before the walk (to hide entries from it) |
| `toV4(doc, rc)` | v5 read, after the walk |
| `topV5Key(key)` | PATCH: the top-level v5 attribute that a v4 attribute becomes |
| `mapSegment({i, seg, v4Name, resource})` | filters: the v5 path parts for one v4 path segment |
| `filterValue(attr, value)` | filters: the v5 value of a v4 filter value |
| `preserve(concrete, stored, fresh, v5Name)` | PATCH: keeps the v5-only details of a matched array entry |
| `codes` | `{'422-X': {reason}}`: the codes the rule reports, which become `<API>-COMPAT-422-X` |

`rc` is the rule context:
- `rc.out.problems.push({code, path, detail})` refuses the request. A problem's `code` is a suffix, such as `'422-X'`.
- `rc.out.warnings.push({code: 'W-…', path})` adds a warning header.
- `rc.api` and `rc.ctx` carry the API name and the request context.

## The rule library (`lib/rules`)

| Builder | Matrix kind or pattern | Example (TMF620) |
| --- | --- | --- |
| `rootType({v5Type, v4Type})` | resource-rename | Catalog → ProductCatalog (G1) |
| `rename({at, v4, v5})` | rename | `productSpecCharacteristicValue` → `characteristicValueSpecification` (S1) |
| `ensureId({at})` | v5 requires an id | `productSpecCharacteristic[].id` (S9) |
| `idToRef({v4Attr, v5Attr, refType, hrefResource})` | id-to-ref | `parentId` → `parent` (K1) |
| `relatedParty({...})` | common pattern RP | `relatedParty` (R1, R2) |
| `relatedEntityWrapper({attr, wrapper, inner, refType})` | common pattern RW | `{role, <inner>: ref}` wrappers |
| `attachment({at})` | common pattern AT | AttachmentRefOrValue (S8, O2) |
| `characteristicValues({at, attr, base, range})` | common pattern CV | polymorphic values, string → integer ranges (S2, S3) |
| `embeddedRefs({attr, valueType, refType, warning})` | oneOf-by-content | a price embedded by value (O1) |
| `typeChange({at, attr, v4, v5})` | type-change | `duration.amount` number → integer |
| `handWritten({row, kind, todo, v4Path, v5Path})` | anything else | a stub: it throws only when a request has data at its path |

Locations (`at`) use the syntax described in `lib/rules/path.js`:
- `a[].b` walks through arrays;
- `x|y` accepts the v4 or the v5 name;
- `forEachAt(doc, at, fn)` visits every node at a location.

## Writing a hand-written rule

1. **Read the matrix row**, with its `decision` and `reviewed` notes, and the two schemas (`build-tmf-compatibility-matrix/scripts/flatten.py`).
2. **Use a builder** where the row is one of the patterns in the table above.
   - If it isn't, write an object with the hooks it needs, next to the stub in `rules/index.js`.
   - Keep the row id in a comment.
3. **Refuse, don't drop.**
   - If v5 can't hold a value, add a problem with a code of the row's own: `422-<RULE>`, or `409-…` for a PATCH that would discard v5 data.
   - If a v4 read leaves something out, add a `W-<RULE>` warning.
4. **Update the row's generated test** in `test/matrix-rows.test.js` if it needs to change, then run `npm test`.
5. **Check the round trip.** Writing a value through v4 and reading it back through v5 (and the reverse) must give the same value.
6. **If the pattern will recur in other APIs**, add a builder to `templates/compat-core/lib/rules`, and a case for it in `generate_rules.py`. Don't leave it hand-written.
