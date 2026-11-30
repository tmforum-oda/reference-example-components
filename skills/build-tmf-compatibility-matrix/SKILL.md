---
name: build-tmf-compatibility-matrix
description: >
  Compare the official v4 (Swagger) and v5 (OpenAPI 3) specifications of a TM Forum Open API and write its v4 ⇄ v5 compatibility matrix: every attribute that was renamed, retyped, added, removed or made polymorphic, with the translation rule, error and warning codes, and the defects found in the v5 specification. Use this before making an ODA Component serve an API at v4 and v5 side by side, when the user asks "what changed between TMF6xx v4 and v5?", "build the compatibility matrix for TMF632", or when add-dual-version-api / create-oda-component reach the matrix step. Produces compatibility-matrix.md and matrix.json, then stops for the user's review.
---

# Build a TMF compatibility matrix

The matrix is the contract for everything that follows. The translation library, the migration, the error codes and the BDD tests are all generated from it. So it is built from the two published specifications by script, not from memory, and **a person reviews it before anything is generated**.

Background: #87 built the TMF620 matrix by hand (`specs/87-productcatalog-tmf620-v4-v5/compatibility-matrix.md`). These scripts reproduce every row of it (`tests/golden-tmf620.json`) and work for any API.

## 1. Get the two specifications

Use `find-tmf-api-versions` to get the exact files (pinned to a commit), and ask the user which v4 and v5 minor versions to compare if there is more than one. Use the v4 the component already runs.

```bash
python skills/find-tmf-api-versions/scripts/api_versions.py --api TMF632 --json api-versions.json
```

Download the two `url`s. For a component that already serves v4, compare against the copy in its source (`…/implementation/api/swagger.yaml`), since that is what it runs.

## 2. Classify

```bash
python skills/build-tmf-compatibility-matrix/scripts/classify.py <v4 spec> <v5 spec> --api TMF632 --out matrix.json
```

- `--resources individual,organization`: limit the scope. The default is every resource with CRUD paths in both versions, except import and export jobs.
- `--v4-url`, `--v5-url`: the pinned URL a file was downloaded from. The matrix records it, so the Sources table points at the published file. Without it, a file inside the working folder is recorded by its relative path and any other file by its name only: a committed matrix never holds a local absolute path.
- `--pair catalog=productCatalog`: pair renamed resources the script didn't pair. It pairs by path, then by a v5 schema that extends the v4 one.
- `--subtype physicalResource=resource:PhysicalResource`: a v4 endpoint whose resources v5 keeps as a subtype under another path (TMF639 v4 `/physicalResource` is v5 `/resource` with `@type PhysicalResource`). Its rows compare the v4 schema with that v5 subtype, and the v4 endpoint becomes a view of the v5 resource, filtered by `@type`. Ask the user before using it: the other choice is a v4-only endpoint that v5 doesn't see.

If the script pairs **no** resources, v5 is a redesign rather than a revision (TMF701: v4 `processFlow`, v5 `process`, `task` and the specifications). Stop and tell the user: dual running needs hand-written rules for nearly everything, and v4 only or v5 only are usually better choices.

It prints the counts: rows, rows to review, hand-written rows, and spec defects. `scripts/flatten.py <v4> <v5> --out DIR` writes the attribute trees as text, which helps when a row is unclear.

## 3. Write the markdown and the defect drafts

```bash
python skills/build-tmf-compatibility-matrix/scripts/render_matrix.py matrix.json --out compatibility-matrix.md --drafts .
```

Keep both files in the work's spec folder, for example `specs/<n>-<component>-tmfxxx-v4-v5/`. `--drafts` writes one upstream issue draft per kind of v5 defect. They are never posted by this skill.

The markdown starts with a **Summary**, generated from the rows:
- the number of rules, by kind, and how many map both ways with no loss;
- a short account of where v4 and v5 don't map both ways;
- a table of v4 features that clients should stop using now, so a later move to v5 loses nothing;
- a table of the v5-only features, with what a v4 client sees instead.

Don't edit the summary by hand. Change the rows and render again.

## 4. Review with the user (stop here)

Show the user, in this order:

1. **Every refuse decision:** the `v4-only-attr` rows. A v4 client that sends one gets a 422, and the migration moves existing values to quarantine. Ask whether any has a v5 home, which would make it a rename. A row whose attribute carries no data, such as `@type` on an object that is not Extensible in v5, can be changed to `v4-only-drop`: accepted, and the value dropped. Check that the v5 home of a proposed rename isn't already taken by an attribute v4 also has (TMF632's `taxDefinition[].@referredType` couldn't become `@type`, because v4 has `@type` there too).
2. **Every `v4-required` row:** data a v5 client may store that v4 can't show (TMF632: a characteristic without `value`). The default leaves such an entry out of v4 reads with a warning and keeps it on a v4 PATCH; confirm that, since a v4 client then doesn't see it at all.
3. **Every `handWritten` row** (✎). No generator writes these, so they become stubs with failing tests.
4. **Every other `needsReview` row** (⚠): renames found by similarity, type and enum changes, and the event mapping.
5. **The spec defects**, and whether to post the drafts upstream (the user's call).

Change `matrix.json` as agreed. Edit a row's `toV5`/`toV4`/`kind`, set `needsReview: false`, and add `"decision"` and `"reviewed"`. Then re-render the markdown. **Don't continue to code generation until the user confirms the matrix.**

## Reading the rows

`references/rule-kinds.md` explains every kind and the common v5 patterns (RelatedParty, related-entity wrappers, ContactMedium, Attachment, characteristic values), with the #87 row each one reproduces. `references/matrix-schema.md` describes the file.

Known limits, which you should tell the user about if they matter:

- **Behaviour the specs leave open** isn't detected, for example default values or custom subtypes. Add those rows by hand.
- **Renames are found by similarity.** A rename with nothing in common is reported as a v4-only row plus a v5-only row. The review catches it.

## Tests

```bash
cd skills/build-tmf-compatibility-matrix && python -m unittest discover -s tests -p "test_*.py"
```

The golden test downloads the official TMF620 v4.0.0 and v5.0.0 files once. Set `TMF620_V4` and `TMF620_V5` to local copies to run it offline.
