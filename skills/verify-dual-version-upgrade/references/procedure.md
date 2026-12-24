# Upgrade verification procedure

The steps verify-dual-version-upgrade runs on a local ODA Canvas, with the commands and
the traps each one checks for. `<skill>` is this skill's folder, `<C>` the component,
`<bdd>` its suite (`source/<C>/tests/bdd`), `<compat>` its compat package
(`source/<C>/shared/<api>-compat`). Keep the working files (values file, seed,
snapshots, reports) outside the repository, for example in a scratch folder.

Ask before each step that changes the cluster. Installing the previous chart replaces
the release of the same name and deletes its data.

## 0. Before you start

- `kubectl config current-context` is the local Canvas (for example `docker-desktop`),
  and the Canvas is installed (`kubectl get crd components.oda.tmforum.org`).
- Unit tests pass: the compat package, both services, metrics and the BDD support
  layer (`npm test` in each).
- The suite passes on docker-compose (`docker compose up -d --build --wait` in `<bdd>`,
  then `npx cucumber-js --profile all`).
- Helm 3.14 or later (for `--reset-then-reuse-values`).

## 1. The two charts

Export the previous published chart and the new one, without changing the checkout:

```
git archive <previous-tag-or-commit> charts/<C> | tar -x -C <work>/previous
git archive <new-branch> charts/<C>             | tar -x -C <work>/new
```

The previous chart runs with its **published** images (its own `values.yaml`). The new
one runs with images built locally from the branch, tagged `-local` and never pushed,
listed in a values file:

```yaml
api:   { image: <repo>/<x>api:<v>-local,   versionLabel: <x>api-<v>-local }
apiv5: { image: <repo>/<x>apiv5:<v>-local, versionLabel: <x>apiv5-<v>-local }
```

**Trap, a published image older than `master`:** the previous chart's published image
may lack fixes that are in `master` (in #87, `productcatalogapi:1.0.0` didn't set
`lifecycleStatus` on create). The seed then holds documents `master` would never
write. The migration must cope with them; note it in the write-up.

## 2. Install the previous chart and seed it

```
helm uninstall r1 -n components --wait        # if there is one: ask first
helm install r1 <work>/previous/charts/<C> -n components \
     --post-renderer python --post-renderer-args <skill>/scripts/postrender.py --wait
```

Use the post-renderer here too. Without it, the upgrade changes the init Jobs' pull
policy, and Kubernetes refuses to change a Job's pod template, so the upgrade fails for
a reason that has nothing to do with the chart.

Wait until the Component is `Complete` and the init Job has finished (it registers the
metrics listener on the v4 hub). Then:

```
python <skill>/scripts/make_seed.py --suite <bdd> --matrix <matrix.json> --out seed.json
node   <skill>/scripts/seed.js      --suite <bdd> --seed seed.json --out seeded.json
python <skill>/scripts/verify.py snapshot --suite <bdd> --compat <compat> --seeded seeded.json --out before.json
```

The seed is the suite's test data plus one document per `v4-only-attr` row (quarantined),
one per `v4-only-drop` row (converted without the value) and one that can't be converted. `--rows` keeps only some rows, to repeat an earlier run.

## 3. Upgrade

```
helm upgrade r1 <work>/new/charts/<C> -n components --values local-values.yaml \
     --post-renderer python --post-renderer-args <skill>/scripts/postrender.py --wait
```

**Trap, `--reuse-values`:** it keeps the old release's values and ignores the new
chart's defaults, so the new templates meet nil values (`<.Values.component.tmf620v5.enabled>:
nil pointer`). Use a values file, or `--reset-then-reuse-values`. Show it once with
`--dry-run` and record the error.

Wait for the Component to be `Complete` and the new ExposedAPI to be ready, then:

```
python <skill>/scripts/verify.py check   --suite <bdd> --compat <compat> --seeded seeded.json --before before.json --out results.json
python <skill>/scripts/verify.py overlap --suite <bdd> --compat <compat> --before before.json --out overlap.json
```

`check` passes when:

- the ExposedAPIs kept their UIDs and every one is ready;
- the v4 deployment rolled, and the init Job is untouched, or replaced if the plan says
  so;
- there is one listener per callback;
- the migration line's counts match the seed (converted = test data + quarantined + dropped,
  quarantined, left unchanged = unconvertible), and every quarantined attribute is in
  `MigrationQuarantine`;
- the compatibility counter has `operation="migration"` series;
- every seeded document reads back: an unconvertible one through v4 only, with v5
  refusing it with `500 ...-UNMIGRATED`;
- a change through v4 and one through v5 each add one to the business-event counter.

`overlap` copies the raw v4 documents from the snapshot straight into MongoDB, which is
what the old v4 pod writes during the rolling update, and checks that v5 converts,
quarantines or refuses them in the same way.

## 4. Tests on the upgraded release, with the seed present

```
cd <bdd> && npx cucumber-js --profile all --format summary --format json:<work>/bdd.json   # through https://localhost
python <skill>/scripts/ctk.py --image tmforumorg/<tmfNNN>-v4.x.y-ctk:<tag> \
       --url https://localhost/r1-<component>/tmf-api/<apiName>/v4/ --out ctk-v4
```

Run the v5 CTK too, if TM Forum publishes one for the API (`docker search tmforumorg/<tmfNNN>-v5`).

**Trap, Prometheus doesn't scrape the counter:** on a Canvas with the default
`openMetricsImplementation`, the API operator adds only `prometheus.io/*` pod
annotations. A Prometheus that selects ServiceMonitors (kube-prometheus-stack) never
scrapes the component's metrics. That's the Canvas gap in oda-canvas#688, not the
component's fault. `check` reads the counter straight from the metrics ExposedAPI. To
show it in Prometheus, add a temporary ServiceMonitor on the `-sm` service, then remove
it.

**Trap, the MCP exposed API:** the Component v1 CRD requires `specification[]` on
every exposed API. If the MCP server's entry has none, the Component is refused with
the MCP server enabled. Check `component.MCPServer.enabled=true` renders an entry with
`specification`.

## 5. Write-up

```
python <skill>/scripts/report.py --api <TMFnnn> --component <C> --previous <old> --new <new> \
       --results results.json --overlap overlap.json --bdd bdd.json --ctk ctk-v4/summary.json \
       --note "<each finding>" --out report
```

This writes `report/results-table.md`, for the API's `tasks.md`, and
`report/write-up.md`, a draft issue or PR comment for the user to post. Never post it,
and never push.

Leave the seed in the release unless the user asks you to remove it. To remove it,
uninstall the release or delete the seeded ids through v4.
