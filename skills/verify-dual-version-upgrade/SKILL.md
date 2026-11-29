---
name: verify-dual-version-upgrade
description: >
  Prove on a running ODA Canvas that an ODA Component's chart upgrade to v4 + v5 dual running of a TM Forum Open API is safe, then write it up. It installs the previous published chart, seeds it through v4 (the test data, one document per v4-only matrix row, one that can't be converted), upgrades to the new chart with locally built images, and checks: ExposedAPI UIDs kept, one listener, the migration and quarantine counts, the read-back through both versions, the business events, the rolling-update overlap, and the BDD suite and TM Forum CTK with the data present. It ends with a results table for tasks.md and a draft issue/PR comment. Use it after generate-dual-version-bdd-tests, when the user asks to "test the upgrade", "check 1.4.6 to 1.5.0 on the Canvas", "prove the migration on Kubernetes", "run the CTK against the upgraded release", or when add-dual-version-api reaches the verification step. It never posts, pushes or publishes images.
---

# Verify the dual-version upgrade

This skill runs spec §4.5 against one API on a local ODA Canvas. The commands, what each check means and the traps are in [references/procedure.md](references/procedure.md); read it before step 3. `K` below is `skills/verify-dual-version-upgrade/scripts`, `<bdd>` the suite (`source/<C>/tests/bdd`), `<compat>` the compat package (`source/<C>/shared/<api>-compat`) and `<work>` a scratch folder outside the repository.

Needs: the suite from generate-dual-version-bdd-tests (its `bdd.config.json` and test data), the reviewed `matrix.json`, the compat package's `compat.config.json`, `kubectl`, Helm 3.14 or later, Docker, Node and Python.

## Ask first

Before anything touches the cluster, say what will happen and wait for a yes:

- the kube context (`kubectl config current-context`) and that it is a local Canvas;
- installing the previous chart replaces the release (usually `r1`) and **deletes its data**;
- images are built locally with `-local` tags, loaded into the local cluster and never pushed.

If the context isn't a local cluster (Docker Desktop, kind, minikube, k3d), stop: this skill doesn't run against shared or production clusters.

## Steps

1. **Unit tests and compose.** Run every unit test (the compat package, both services, metrics, the suite's `npm run test:unit`), then the suite on docker-compose. Stop if anything fails: the Canvas run would only find the same thing more slowly.
2. **Charts and images.** Export the previous published chart and the new one with `git archive`. Build the new chart's images from the branch with `-local` tags, and write `<work>/local-values.yaml` with the image overrides (procedure §1). Check the previous chart's published image against `master`, and report it if the image is older (procedure §1, trap).
3. **Install the previous chart and seed it.** Use the post-renderer `K/postrender.py`, even for this install (procedure §2). Wait for `Complete` and the init Job. Then:

   ```powershell
   python K/make_seed.py --suite <bdd> --matrix <matrix.json> --out <work>/seed.json
   node   K/seed.js      --suite <bdd> --seed <work>/seed.json --out <work>/seeded.json
   python K/verify.py snapshot --suite <bdd> --compat <compat> --seeded <work>/seeded.json --out <work>/before.json
   ```

   Report what was seeded: the test data, the quarantined documents (one per `v4-only-attr` row), the dropped ones (one per `v4-only-drop` row: the migration must convert them without the value), and the unconvertible one. `make_seed.py` lists rows it couldn't sample. To repeat an earlier run, pass `--rows`.
4. **Upgrade.** Show the `--reuse-values` trap once with `--dry-run` and note the error. Then `helm upgrade` with the values file and the post-renderer (procedure §3), and wait for `Complete` and the new ExposedAPI.
5. **Check.**

   ```powershell
   python K/verify.py check   --suite <bdd> --compat <compat> --seeded <work>/seeded.json --before <work>/before.json --out <work>/results.json
   python K/verify.py overlap --suite <bdd> --compat <compat> --before <work>/before.json --out <work>/overlap.json
   ```

   Explain each FAIL from the evidence before going on: logs, the Mongo record, the response body. A FAIL can be a component defect, a gap in the checks, or a known trap. Say which, and don't change the checks to make one pass.
6. **Tests on the upgraded release, with the seed present.** The BDD suite through the gateway, with `--format json:<work>/bdd.json`. The v4 CTK with `K/ctk.py`, and the v5 CTK if TM Forum publishes one (procedure §4).
7. **Write-up.**

   ```powershell
   python K/report.py --api <TMFnnn> --component <C> --previous <old> --new <new> --results <work>/results.json --overlap <work>/overlap.json --bdd <work>/bdd.json --ctk <work>/ctk-v4/summary.json --note "<finding>" --out <work>/report
   ```

   Add `report/results-table.md` to the API's `tasks.md`, with a `--note` for each finding and trap met. Show the user `report/write-up.md` as a draft. **Never post it**, and never push, open a PR, comment on an issue or publish an image. Those are the user's to do.

Leave the seed in the release, so the user can look at it. Say how to remove it.

## What the checks prove

| Check | Proves |
| --- | --- |
| ExposedAPI UIDs kept | The Canvas updated the existing APIs rather than recreating them, so clients and dependent components keep their routes. |
| Jobs untouched | The init Job didn't run again, so it didn't add a second listener. |
| Listeners | One per callback, so events aren't delivered twice. |
| Migration line and quarantine | Every v4 document was converted, quarantined or left for a person, and the counts are the seed's. |
| Read-back | v4 clients see their data unchanged, and v5 sees it converted. v5 refuses what couldn't be converted and names the reason. |
| Business events | Both versions still notify the listeners after the upgrade. |
| Overlap | A document the old v4 pod writes after the migration is still handled correctly. |
| BDD suite and CTK with the seed present | Migrated data doesn't break conformance. |

## Evals

`evals/evals.json`: the TMF620 rerun (1.4.6 → 1.5.0 on #88), a refusal on a non-local context, and a FAIL that has to be explained rather than hidden.
