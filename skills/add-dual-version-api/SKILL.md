---
name: add-dual-version-api
description: >
  Take an existing ODA Component that serves a TM Forum Open API at v4 to v4 + v5 side by side over one v5-format store, by running the dual-version skills in order with a review gate between each: find-tmf-api-versions and the rename-release check, build-tmf-compatibility-matrix, implement-dual-version-api, generate-dual-version-bdd-tests and verify-dual-version-upgrade, recording everything in specs/<n>-<component>-tmfxxx-v4-v5/spec.md and tasks.md in the #87 layout. Use it when the user asks to "add TMF632 v5 to Party Management", "make this component serve v4 and v5", "retrofit v5 onto charts/X", "which APIs of this chart could get v5?", or "do for TMF6xx what #87 did for TMF620". For a new component use create-oda-component instead. It never commits, pushes, opens PRs or posts.
---

# Add a v5 version to an existing API

This skill is the retrofit entry point (spec §4.6). It decides **what** to do, runs the other dual-version skills one at a time, and stops for the maintainer's review between them. It writes no code of its own. In the commands, `A` is `skills/add-dual-version-api/scripts`, `<C>` the chart and source folder name (`PartyManagement`).

## 1. Plan

```powershell
python A/plan.py --chart charts/<C> --json <work>/plan.json
```

The planner runs `find-tmf-api-versions` on the chart, for what TM Forum publishes today. It reports each core exposed API with one of four statuses:

| Status | Meaning | What to say |
| --- | --- | --- |
| `no` | Doesn't qualify: no v5, TMF672 (the Canvas needs it at v5), or a security API | The reason. Nothing to do. |
| `done` | The chart already exposes it at v4 and v5 | Nothing to do. |
| `elsewhere` | A `specs/*-tmfxxx-v4-v5` folder is on another branch | The branch: finish or merge that work, don't start again. |
| `candidate` | Qualifies, and nothing has been done yet | The default versions and the rename check |

If no API is a candidate, say so and why, then stop. That is the expected answer for Product Catalog today: TMF620 is on the #87 branch, and TMF671 has no v5.

Otherwise, ask the user:
- which candidate API to do;
- which v4 and v5 minor versions to use. The defaults are the v4 the component runs and the latest v5, and the planner lists every published minor.

## 2. Rename release first, if it's needed

If the plan says a rename release is needed (spec §3, rule 7), **that comes first, as its own chart version, change and PR**. The dual-version change must not rename anything that already exists, so the v4 ExposedAPI keeps its name and UID. The planner lists what the rename involves:

- renaming the v4 deployment and service to `…v4` (the deployment is replaced, not rolled);
- moving a hard-coded service name to `<API>_V4_API_URL`, which the chart sets (rule 8);
- renaming an initialization Job whose pod template changes;
- making `POST /hub` idempotent before that Job registers again.

Model it on Product Catalog chart 1.4.6 (#89), including the README's "Upgrading to" section. Propose it to the user as a separate piece of work. Don't build the matrix until the user says the rename release is done, or decides to do the rename work first.

## 3. Start the spec folder

```powershell
python A/start.py --plan <work>/plan.json --api <TMFnnn> --name <n>-<component>-<tmfnnn>-v4-v5 [--issue "#<n>"] [--v4 <minor>] [--v5 <minor>]
```

This writes `specs/<name>/spec.md` and `tasks.md` from `templates/`. Ask the user for the issue number; without one, the name uses `00`. Keep both files up to date: after each step, mark the task done and add a **Result** bullet with the numbers, findings and decisions, as #87's `tasks.md` does.

## 4. Run the skills, one gate at a time

| Task | Skill | Stop for review of |
| --- | --- | --- |
| T1 | `build-tmf-compatibility-matrix` | the `needsReview` and hand-written rows, and the spec defects (drafted as upstream issues, not posted) |
| T2–T4 | `implement-dual-version-api` | the generated rules for hand-written rows, failing unit tests, and the chart diff |
| T5–T6 | `generate-dual-version-bdd-tests` | `bdd.config.json`'s `review` list and the drafted test data; then the suite green on docker-compose |
| T7 | `verify-dual-version-upgrade` | each FAIL, explained (it asks before touching the cluster) |

Follow each skill's own SKILL.md for its steps. At every gate:
- show what was produced and what needs a decision;
- wait for the answer;
- record the decision in `spec.md` §5 or §9.

Don't run ahead to the next skill while a gate is open. Each skill builds on the reviewed output of the last.

## 5. Stop before anything leaves the machine

The finished state is:
- the code and chart in the working tree;
- `tasks.md` with every result;
- verify-dual-version-upgrade's results table and draft write-up.

Commits, pushes, PRs, issue comments and upstream issues are the maintainer's. Offer them; don't do them.

## Evals

`evals/evals.json` covers three cases:
- Product Catalog: nothing qualifies, and why;
- Party Management: the rename release first, then the matrix;
- a gate that must not be skipped.
