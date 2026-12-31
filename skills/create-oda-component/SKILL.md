---
name: create-oda-component
description: >
  Build a complete TM Forum ODA Component implementation from scratch, including Node.js microservice source code, Dockerfiles, and Kubernetes Helm charts. Use this skill whenever the user wants to:
  - Create, build, scaffold, implement, or generate an ODA Component
  - Build an implementation for a standard TMForum component (TMFC001 through TMFC062)
  - Generate source code and/or Helm charts following the ODA Component standard
  - Ask "how do I build TMFC006?" or "I want to implement Service Catalog Management"
  Invoke whenever you see: "create ODA component", "build TMForum component", "scaffold TMFC", "implement ODA", "new ODA component", or any mention of TMFCxxx component codes.
---

# Create ODA Component

A standalone skill for building complete TM Forum ODA Component implementations. All reference patterns and reusable template files are bundled within this skill in the `templates/` directory, so the skill can be installed in any repository.

## What you will build

For each new component you generate:
1. **Source code** (`source/{ComponentName}/`) — Node.js microservices for each exposed API, plus initialization jobs and a metrics microservice
2. **Helm chart** (`charts/{ComponentName}/`) — Kubernetes manifests including the ODA Component CRD, API deployments, MongoDB, services, jobs, and PVC

Before starting, read these reference files as needed:
- `references/component-list.md` — Full list of ODA Components and spec URL pattern
- `references/source-patterns.md` — Source code structure, Node.js patterns, dockerfiles
- `references/chart-patterns.md` — Helm chart structure and template patterns
- `references/dual-version.md` — v4 + v5 side by side, or v5 only, for APIs published at both (Step 2b)

Template files bundled in this skill:
- `templates/source/utils/` — 15 shared Node.js utility files (copy verbatim into every microservice)
- `templates/source/index.js` — Entry point of an API microservice (set the default component name)
- `templates/source/tests/` — API tests, driven by a config file that lists the resources (Step 6)
- `templates/source/index.html_replacement` — Swagger UI customization file
- `templates/source/roleInitializationMicroservice/` — Role init job implementation (copy verbatim)
- `templates/source/openMetricsMicroservice/` — Metrics microservice implementation (customize counter name)
- `templates/source/componentInitializationMicroservice/` — Component init job reference (customize API URL)
- `templates/source/MCPServerMicroservice/` — MCP server reference implementation (customize per component)
- `templates/charts/templates/deployment-rolemanagement.yaml` — Conditional role management deployment template
- `templates/charts/README.md` — Chart README reference example

---

## Step 1 — Component Selection

Ask the user which ODA Component they want to build. Read `references/component-list.md` and present the full table of ~35 components so the user can choose by code (e.g. `TMFC006`) or name (e.g. "Service Catalog Management").

Once the user picks a component, fetch the official specification YAML:
```
https://raw.githubusercontent.com/tmforum-rand/TMForum-ODA-Ready-for-publication/v1.0.0/{CODE}-{ShortName}/Specification/{CODE}-{ShortName}.yaml
```

Parse the fetched YAML to understand:
- `spec.componentMetadata` — id, name, description, functionalBlock, publicationDate
- `spec.coreFunction.exposedAPIs` — APIs the component exposes (check `required` field)
- `spec.coreFunction.dependentAPIs` — APIs the component consumes
- `spec.securityFunction.exposedAPIs` — Security API (typically TMF672 PermissionSpecificationSet)
- `spec.managementFunction.exposedAPIs` — Management API (typically open metrics)
- `spec.eventNotification` — Published and subscribed events

---

## Step 2 — API Selection

Identify which exposed APIs are mandatory (`required: true`) and which are optional (`required: false`).

**Always implement:**
- All mandatory exposed APIs (`required: true` in the spec's `coreFunction.exposedAPIs`)
- The security API — use the existing shared **`permissionspecapi`** (TMF672 PermissionSpecificationSet) image. This is the standard for all components. Take its organization and version from its entry in `dockerbuild-config.yaml` (in a repository without that entry, `tmforumodacanvas/permissionspecapi:1.0.0`). Version 1.0.0 refuses a PATCH that changes the permissions in a set; 1.0.1 and later accept it.
- The management API (open metrics — use a component-specific tag, e.g. `tmforumodacanvas/{componentnamelower}metrics:1.0.0`)

**Ask the user about each optional API:**
> "The specification includes these optional exposed APIs. Which would you like to implement?
> - [ ] {API name} ({TMFXXX}) — {short description from spec}
> - [ ] {API name} ({TMFXXX}) — ..."

Also ask:
> "Would you also like to generate an MCP server microservice for AI agent access to this component's APIs? (Following the Python/FastMCP pattern from ProductCatalog)"

Note which APIs the user selects — this determines what microservices and Helm templates to generate.

---

## Step 2b — API versions (v4, v4 + v5, or v5 only)

Some TM Forum Open APIs are published at both v4 and v5. For those, the component can run v4 only, v4 and v5 side by side over one store, or v5 only. Read `references/dual-version.md` before this step.

**First, check the dual-version skills are installed.** They are `find-tmf-api-versions`, `implement-dual-version-api` and `generate-dual-version-bdd-tests`, in `skills/` or as installed skills. If any is missing, say once: "The dual-version skills aren't installed, so every API is generated at the version its specification names (v4)". Then skip to Step 3. Everything else in this skill stays as it is.

Otherwise, find out which selected APIs qualify, from what TM Forum publishes today (never from memory):

```bash
python skills/find-tmf-api-versions/scripts/api_versions.py --api {TMFXXX} {TMFYYY} --json api-versions.json
```

Pass every selected core exposed API. An API qualifies when it is published at v4 **and** v5 and is a core exposed API. **Never offer a choice for TMF672**: the Canvas needs it at v5, and it is the security API. The same goes for TMF669, MCP and metrics, and any API with no v5. For those, say nothing and keep the single version.

For each qualifying API, ask once:

> "{TMFXXX} {name} is published at v4 ({v4 minors}) and v5 ({v5 minors}). Which do you want?
> 1. v4 only (as today)
> 2. v4 and v5 side by side over one store (v4 clients keep working; v5 clients see the same data)
> 3. v5 only"

Then ask **only for the minors of the chosen versions**, defaulting to the one in the component specification for v4 and the latest for v5. For example: "Which v5 minor? 5.0.0 is the only one published." With one published minor, state it rather than asking.

Record each choice as `mode: v4 | dual | v5` with its minors. Steps 4, 5 and 6b use it.

**Before you settle on `dual`, compare the resources of the two versions.** v5 sometimes folds several v4 endpoints into one. For example, TMF639 v4 `/physicalResource` and `/logicalResource` are v5 `/resource` with `@type` `PhysicalResource` or `LogicalResource`. When a v4 endpoint has no v5 endpoint of its own, tell the user and ask how to map it. The usual answer is "map to the v5 endpoint by `@type`": pass `--subtype <v4 path>=<v5 path>:<v5 @type>` to `build-tmf-compatibility-matrix`. Otherwise the matrix pairs the endpoint with nothing, and the v4 service serves data that v5 can't see.

---

## Step 3 — Gather Docker Registry Info

Components in this repository publish their images to the **`tmforumodacanvas`** Docker Hub organization, built by the *Build Component Images* workflow (`.github/workflows/build-images.yml`) from `dockerbuild-config.yaml`. Use `tmforumodacanvas` as `{dockerhub-namespace}` unless you are generating the component into a different repository; then ask the user:
> "What Docker Hub username or container registry namespace should I use for the new images? (e.g. `myorg`)"

This is used in `dockerbuild-config.yaml` and `values.yaml`.

`dockerbuild-config.yaml` has a **default `organization`** at the top, and an image entry can set its own `organization` to go somewhere else. The workflow publishes each image there, with the repository's Docker Hub login, so the login must be allowed to push to it.
- **Use the default** unless the user names another namespace, or the login can't push to the default (a fork's login usually can't push to `tmforumodacanvas`; the other entries show what the repository does).
- **For another namespace**, set `organization` on each new image's entry. Ask the user to confirm that the workflow's Docker Hub login can push there.
- **`values.yaml` must name the same organization as the entry**, or the chart pulls images that the workflow never publishes.
- **In a repository without a `dockerbuild-config.yaml`**, ask for the namespace.

---

## Step 4 — Generate Source Code

Read `references/source-patterns.md` for all patterns before generating files.

Create `source/{ComponentName}/` with this structure:

### 4a — For each selected exposed API (including mandatory ones)

Create `{apiname}Microservice/implementation/` with:

**`api/swagger.yaml`** — Download the OpenAPI spec from the URL in the specification YAML's `specification[0].url` field. Save it as `swagger.yaml`. This is the spec the Node.js server loads at startup.
- Always use YAML format. Never use JSON (`swagger.json`) — `swaggerUtils.js` reads `swagger.yaml` exclusively.
- Always remove the `host:` field from the downloaded spec (delete the line entirely). Leaving `host` undefined causes swagger-ui to use the current page's host, which is correct behaviour when the API is accessed through the ODA Canvas ingress at `localhost`. A hardcoded value such as `serverRoot` or any other placeholder will cause swagger-ui to show a wrong Base URL.
- After downloading, add `x-swagger-router-controller` to every operation in the spec. Map each operation's first tag to the corresponding PascalCase controller filename (e.g. tag `productOrder` → controller `ProductOrder`). This is required because Linux's case-sensitive filesystem cannot match a lowercase tag name to a PascalCase `.js` file. Without this field, `swagger-tools` will fail at runtime with `Cannot resolve the configured swagger-router handler`. The mapping pattern is: take the tag, split on spaces (for multi-word tags), PascalCase each word, join — e.g. `events subscription` → `EventsSubscription`, `notification listeners (client side)` → `NotificationListenersClientSide`.

**`index.js`** — Copy `templates/source/index.js` and replace `{componentnamelower}`, which sets the default component name for local testing. Points to keep:
- `/healthz` answers 200 once MongoDB does. The startup probe can use it, and it needs no token.
- A request that fails validation answers 400, through `errorHandler`
- The swagger basePath comes from the downloaded swagger spec
- Always register the entrypoint after swagger-ui: `app.use(swaggerDoc.basePath, entrypointUtils.entrypoint)` — this provides a JSON `_links` document at the API root
- Always use `swagger-ui-dist` for the swagger UI (pass `apiDocs`, `swaggerUi`, and `swaggerUiDir` to `middleware.swaggerUi()`)
- Always use the `TError`/`sendError` error handler pattern (not a simple `res.end` handler)

**`controllers/{Resource}.js`** — One file per resource defined in the swagger spec. Use the thin-passthrough pattern. Inspect the swagger spec's `paths` to identify which resources exist and which CRUD operations each supports.

**`service/{Resource}Service.js`** — One file per resource. Each function calls one generic operation: `createResource`, `patchResource` or `deleteResource` from `writeResource.js`, `listResource` or `retrieveResource` (the pattern is in `references/source-patterns.md`). They validate the request, answer with the right status, and publish the event. Don't write the MongoDB calls by hand.

**Mandatory response attributes.** The conformance kits check attributes that clients may leave out of a POST, such as `lifecycleStatus` and `isBundle` in TMF633. Compare each resource's `required` list with that of its `_Create` definition, and set defaults for the difference in `processAssignmentRules` in `utils/operations.js`. The operation name there is the swagger `operationId`.

**Critical**: `registerListener` and `unregisterListener` must **always** delegate to `notificationUtils.register(req, res, next)` and `notificationUtils.unregister(req, res, next)` respectively — never use the generic CRUD pattern for these. This ensures hub subscriptions are stored in the `HUB` collection that `notificationUtils.publish` reads from when dispatching events to registered listeners. Registering the same listener again returns the existing one, so the initialization job can run on every upgrade.

**Event names** come from the swagger spec's own definitions, for example `ServiceCatalogCreateEvent`. `notificationUtils.js` looks them up, and sends nothing for a change that the specification has no event for. Keep the `...Event` definitions in `swagger.yaml`.

**`utils/`** — Copy all 15 utility files from `templates/source/utils/` (bundled in this skill) verbatim into each microservice. These are shared utilities that work across any TMF API.

**`package.json`** — Follow the pattern from `references/source-patterns.md`, updating `name` and `description` to match the specific API (e.g. `"name": "service-catalog-management"`, `"description": "TMF API Reference: TMF633 - Service Catalog Management"`).

**`config.json`** — `{"strict_schema": true}`

**`index.html_replacement`** — Copy from `templates/source/index.html_replacement` (bundled in this skill)

### 4a-dual — APIs with v4 + v5 or v5 only (Step 2b)

For an API whose mode is `v4`, 4a is all there is. For the other two modes, follow `references/dual-version.md` and use `implement-dual-version-api`, not hand-written code:

- **`dual`:**
  - Generate the v4 service as in 4a, in `{apiname}V4Microservice`.
  - Build the matrix with `build-tmf-compatibility-matrix`, then stop for its review.
  - Run `implement-dual-version-api` in **greenfield dual** mode. This gives the compat package, v4 on v5 storage, `{apiname}V5Microservice` with `/hub` and events, and the counter.
  - Its migration runs on an empty database, so it does nothing.
- **`v5`:** run `implement-dual-version-api` in **v5 only** mode (`make_v5.py` without `--compat`), into `{apiname}V5Microservice`. There is no v4 service, matrix, compat package, migration or counter.

Dockerfiles are `{x}-v4-dockerfile` and `{x}-v5-dockerfile`. Register both images in 4g.

The component initialization Job always registers the metrics listener on the `/hub` of one version:
- with `dual`, on **v4**, as before;
- with `v5`, on **v5**.

It reads the URL from `{TMFXXX}_V4_API_URL` or `{TMFXXX}_V5_API_URL`, which the chart sets (never a hard-coded service name).

### 4b — Role Initialization Microservice

Create `roleInitializationMicroservice/implementation/` using the pattern from `references/source-patterns.md`. This is identical across all components — copy from `templates/source/roleInitializationMicroservice/` (bundled in this skill). The `initialization.js` supports both TMF669 and TMF672 via the `USE_PERMISSION_SPEC` env var.

### 4c — Open Metrics Microservice

Create `openMetricsMicroservice/` using the pattern from `references/source-patterns.md`. Copy `templates/source/openMetricsMicroservice/`. It serves the metrics at `/{COMPONENT_NAME}/metrics`, the path that the component exposes. Customize:
- Counter name: `{componentnamelower}_api_counter` — **Important**: Prometheus metric names must match `[a-zA-Z_:][a-zA-Z0-9_:]*` (no hyphens). Always derive the metric name by replacing hyphens with underscores: `const metricName = componentName.replace(/-/g, '_');` then use `metricName + '_api_counter'`. The `COMPONENT_NAME` env var at runtime is typically `{release}-{componentname}` (e.g. `pi1-productinventory`), which contains hyphens.
- Description: reference the specific TMF API being monitored

### 4d — Dockerfiles

Create one dockerfile per microservice following the `FROM node:16 / COPY / WORKDIR / RUN npm install / EXPOSE 8080 / CMD` pattern.

Use `FROM node:10.19` for roleInitializationMicroservice and openMetricsMicroservice (no port expose for role init).

### 4e — MCP Server (if user requested)

Follow the Python/FastMCP pattern from `templates/source/MCPServerMicroservice/` (bundled in this skill — the `product_catalog_mcp_server.py` and `product_catalog_api.py` are ProductCatalog-specific examples to use as reference). Create:
- `{componentname}MCPServerMicroservice/{componentname}_mcp_server.py` — FastMCP server with tools for each resource CRUD operation
- `{componentname}MCPServerMicroservice/{componentname}_api.py` — httpx async API client
- `{componentname}MCPServerMicroservice/pyproject.toml` — Python dependencies (fastmcp, httpx, uvicorn)
- `{componentname}-mcp-dockerfile` — `FROM python:3.13`, `RUN pip install .`, `CMD python {componentname}_mcp_server.py`

### 4f — API tests

Copy `templates/source/tests/` to `source/{ComponentName}/tests/`. Fill in `package.json`, and list every service and resource in `api.test.config.json`. The comment at the top of `api.test.js` explains each setting. Add tests of the component's own rules to the same folder.

### 4g — Register the images

Add one entry per new image to `dockerbuild-config.yaml` at the repository root, following the existing entries (with `organization` too, if Step 3 chose another one than the default):

```yaml
  # {ComponentName}
  - name: {componentnamelower}api
    version: 1.0.0
    context: source/{ComponentName}
    dockerfile: {componentnamelower}-dockerfile
    paths:
      - source/{ComponentName}/{componentnamelower}-dockerfile
      - source/{ComponentName}/{componentname}Microservice
```

`paths` lists the Dockerfile and every directory it copies from; a change under them makes the workflow rebuild the image. Do not add `republishedFrom`.

**Naming rules**: each image name must be unique across the file, because every image is built from exactly one Dockerfile. Use `{componentnamelower}metrics` for the metrics image and `{componentnamelower}-roleinitialization` for the role initialization image, rather than another component's image.

**Do not add a `permissionspecapi` or `partyroleapi` entry** — both are shared images built from the ProductCatalog source, and already have an entry there.

---

## Step 5 — Generate Helm Chart

Read `references/chart-patterns.md` for all patterns before generating templates.

Create `charts/{ComponentName}/`:

### Chart.yaml

Fill in `name` (lowercase component name), `description` mentioning the component code and name, `version: 1.0.0`.

### values.yaml

Fill in from the parsed specification YAML:
- `component.id` — from `componentMetadata.id`
- `component.name` — lowercase component name
- `component.functionalBlock` — from `componentMetadata.functionalBlock`
- `component.publicationDate` — from `componentMetadata.publicationDate`
- `api.image` — `{dockerhub-namespace}/{componentname}api:1.0.0`
- `permissionspec.image` — the shared `permissionspecapi` image (Step 2), `permissionspec.enabled: true` — always default to permissionspec
- `partyrole.image` — the shared `partyroleapi` image, from its `dockerbuild-config.yaml` entry in the same way, kept for reference but `permissionspec.enabled: true` means it won't be used
- `initialization.image` — `{dockerhub-namespace}/{componentnamelower}initialization:1.0.0`
- `roleinitialization.image` — `{dockerhub-namespace}/{componentnamelower}-roleinitialization:1.0.0`
- Every image goes in `values.yaml` — never hard-code an image in a template
- Add sections for each optional API that was selected (e.g. `promotionmgmt.image`, `promotionmgmt.enabled: false`)

### templates/component-{componentname}.yaml (the ODA Component CRD)

This is the most important template. Build it from the fetched specification YAML:

1. `spec.componentMetadata` — pull description, functionalBlock, id, name from the spec
2. `spec.coreFunction.exposedAPIs` — add each selected API with proper `gatewayConfiguration` block using `{{.Values.component.apipolicy.*}}` Helm template expressions
3. For optional APIs, wrap in `{{- if .Values.{optionalapi}.enabled }}` conditional
4. For MCP server, wrap in `{{- if .Values.component.MCPServer.enabled }}`
5. `spec.coreFunction.dependentAPIs` — wrap in `{{- if .Values.component.dependentAPIs.enabled }}` conditional with `{{- else }}` that outputs `[]`
6. `spec.managementFunction` — standard open metrics block
7. `spec.securityFunction` — conditional TMF672 block using `{{- if .Values.permissionspec.enabled }}`

**Critical**: Every path must use `{{.Release.Name}}-{{.Values.component.name}}` as the prefix. The API path should follow the pattern: `/{release}-{componentname}/tmf-api/{apiPath}/v{n}`.

### templates/ (remaining templates)

Generate the following, following `references/chart-patterns.md` patterns exactly:
- `deployment-{primary-api}api.yaml` — customize `startupProbe` path to a real endpoint of that API
- `deployment-mongodb.yaml` — standard, copy pattern verbatim
- `deployment-metricsapi.yaml` — standard, copy pattern verbatim
- `deployment-rolemanagement.yaml` — conditional permissionspec/partyrole
- `service-{primary-api}api.yaml` — NodePort service for each API
- `service-mongodb.yaml` — standard MongoDB service
- `service-registerallevents.yaml` — metrics service (port 4000, selector: metricsapi)
- `service-rolemanagement.yaml` — conditional service (permissionspecapi or partyroleapi)
- `job-roleinitialization.yaml` — standard role init job (image from `{{.Values.roleinitialization.image}}`)
- `job-{componentname}initialization.yaml` — component-specific init job (image from `{{.Values.initialization.image}}`). Its name ends in the release revision, so that it runs on every upgrade
- `persistentVolumeClaim-mongodb.yaml` — standard 5Gi PVC

For each optional API that the user chose to include, add corresponding `deployment-{optionalapi}api.yaml` and `service-{optionalapi}api.yaml` templates (conditional on `{{- if .Values.{optionalapi}.enabled }}`).

### Versions chosen in Step 2b

`references/dual-version.md` has the templates. In short:

- **Naming from the start.** The deployment and service are `{{.Release.Name}}-{x}v4` and `{{.Release.Name}}-{x}v5`, even in `v4` mode when the API qualifies. Then adding v5 later never needs a rename release.
- **`dual`:**
  - one exposed API with **two `specification[]` entries**, each with its own `url`, `version`, `apiType`, `implementation`, `path`, `developerUI` and `port`; `id` and `gatewayConfiguration` stay at the root;
  - the v5 entry and its deployment and service wrapped in `{{- if .Values.component.{tmfxxx}v5.enabled }}`;
  - in `values.yaml`, `component.{tmfxxx}v5.enabled: true` and `apiv5.image`;
  - `METRICS_COMPATIBILITY_URL` on both deployments, and `{TMFXXX}_V4_API_URL` on the init Job.
- **`v5`:**
  - one `specification[]` entry for v5;
  - the deployment and service `{x}v5`;
  - `{TMFXXX}_V5_API_URL` on the init Job.
- **Every exposed API uses `specification[]`**, the MCP server's included: the Component v1 CRD refuses the Component otherwise.

---

## Step 6 — Verify

After generation, run:
```bash
helm lint charts/{ComponentName}/
```

Fix any lint errors before finishing. Common issues:
- Missing required values in `values.yaml` that templates reference
- Port name string too long (Kubernetes limit is 15 characters)
- Indentation errors in generated YAML

### 6a — API tests and conformance kits

`helm lint` says nothing about the APIs, so run them. Do both before Step 7, and fix what fails in the component, not in the test.

**1. The API tests from Step 4f**, with a real MongoDB:

```bash
docker run -d --name api-test-mongo -p 27017:27017 mongo:5.0.1
npm install --prefix source/{ComponentName}/{apiname}Microservice/implementation   # each service, and openMetricsMicroservice
npm test --prefix source/{ComponentName}/tests
```

They cover create, read, change, delete and 404 for each resource, one event per write with the specification's name, a listener registered twice, 400 for an invalid body, the date filters, and the metrics.

**2. The TM Forum conformance kit (CTK) of each v4 API**, where one is published on Docker Hub as `tmforumorg/tmf{nnn}-v{version}-ctk`. Start the service locally with the same MongoDB, then:

- if `verify-dual-version-upgrade` is installed, use its script, which works for any API:

  ```bash
  python skills/verify-dual-version-upgrade/scripts/ctk.py --image tmforumorg/tmf{nnn}-v{version}-ctk:{tag} --url http://localhost:8080/r1-{componentnamelower}/tmf-api/{apiPath}/v{n}/ --out <scratch folder>/ctk
  ```

- otherwise, take `/app/config.json` out of the image, change only its `url`, mount it at `/config/config.json`, and mount a folder at `/app/reports`. The kit runs in a container, so its `url` can't be `localhost`: use `host.docker.internal`, or `--network host` on Linux.

A kit's container runs `npm install` when it starts, so it needs the npm registry. The kits send no valid token, so run them with access checks off. Report assertions passed and failed per kit. If no kit is published for an API, or Docker isn't available, say that it was not run.

**A whole-component kit** (for example TMFC006) can require TMF669 as the security API, while the chart exposes TMF672 by default. Install with `--set permissionspec.enabled=false` for that run, and tell the user.

### 6b — Versions chosen in Step 2b

For each API in `dual` or `v5` mode:

1. **Render both ways.** `helm template` must render:
   - with the switch on: one ExposedAPI per version;
   - with `--set component.{tmfxxx}v5.enabled=false`: v4 only.

   Also render once with `--set component.MCPServer.enabled=true`, and check that every exposed API in the Component has a `specification`.
2. **Unit tests.** Run them for the compat package, both services and metrics (`npm test` in each).
3. **The BDD suite.** Generate it with `generate-dual-version-bdd-tests`, stopping for its review, and run it on its docker-compose stack.

Report the results per API. The upgrade check (`verify-dual-version-upgrade`) is for later chart versions: a new component has no previous release to upgrade from.

---

## Step 7 — Build the Docker Images

After helm lint passes, check that each new image builds (from the repository root):

```bash
python scripts/images.py build {componentnamelower}api
```

Do not push the images by hand. When the pull request is opened, the *Build Component Images* workflow builds the new images; when it is merged, the workflow builds them for `linux/amd64` and `linux/arm64` and pushes them to Docker Hub.

---

## Step 8 — Generate README Files

### Chart README (`charts/{ComponentName}/README.md`)

Model this on `templates/charts/README.md` (bundled in this skill). Include:

1. **Title and intro** — `# Example {ComponentName} component` with a one-line description linking to the TM Forum component directory page.

2. **Functionality section** — describe each function area:
   - **Core function** — list mandatory and optional exposed APIs, and any dependent APIs. For each optional feature, show the `--set` override to enable it:
     ```
     helm install <release name> oda-components/{componentnamelower} --set {feature}.enabled=true -n components
     ```
   - **Management function** — describe the open metrics endpoint and what business events are counted, mention Open Telemetry tracing with the OTLP config snippet from `values.yaml`.
   - **Security function** — describe the conditional TMF672/TMF669 role management with `permissionspec.enabled`.

3. **Microservices list** — bullet list of all microservices deployed, one line each describing what they do.

4. **Installation section** — step-by-step:
   ```
   helm install r1 .\{componentnamelower} -n components
   ```
   Show the `kubectl get components -n components` verification command and expected output with `DEPLOYMENT_STATUS: Complete`.

5. **Configuration table** — Markdown table of all configurable `values.yaml` keys with columns `Variable Name`, `Default`, `Explanation`. Cover at minimum:
   - `mongodb.port`, `mongodb.database`
   - `api.image`
   - `api.otlp.console.enabled`, `api.otlp.protobuffCollector.enabled`, `api.otlp.protobuffCollector.url`
   - `metrics.image`
   - `permissionspec.enabled`
   - Any component-specific optional API flags (e.g. `promotionmgmt.enabled`)

---

### Source README (`source/{ComponentName}/README.md`)

Create a new file explaining the source code structure for developers who want to understand or extend it. Include:

1. **Title and intro** — `# {ComponentName} Source Code` — explain this is the Node.js reference implementation of the ODA component, and link to the chart folder for deployment.

2. **Repository structure** — a tree or table listing each top-level directory with a one-line description:
   | Directory | Description |
   |-----------|-------------|
   | `{componentname}Microservice/` | Node.js implementation of the TMF{xxx} {API Name} Open API |
   | `roleInitializationMicroservice/` | Bootstraps the initial role (PermissionSpecificationSet or PartyRole) on first deploy |
   | `{componentname}InitializationMicroservice/` | Registers the metrics microservice as an event listener on every install and upgrade |
   | `tests/` | API tests, run against a real MongoDB |
   | `openMetricsMicroservice/` | Prometheus/OpenMetrics endpoint that counts business events |
   | `*-dockerfile` | Dockerfile for each microservice |

3. **Architecture overview** — a short paragraph describing how the microservices interact:
   - The main API microservice stores data in MongoDB and publishes events to registered listeners via the hub endpoint.
   - The initialization job registers the metrics microservice as a listener, on every install and upgrade.
   - The metrics microservice receives events and increments Prometheus counters.
   - The role initialization job creates the initial role in the permission/partyrole API on startup.

4. **Main API microservice deep-dive** (`{componentname}Microservice/implementation/`) — describe the layout:
   | File/Folder | Description |
   |-------------|-------------|
   | `index.js` | Entry point — loads swagger, wires middleware, starts HTTP server |
   | `api/swagger.yaml` | OpenAPI spec — defines all routes and schemas |
   | `controllers/` | Thin passthrough — maps swagger operationIds to service functions |
   | `service/` | Business logic — MongoDB CRUD, event publishing |
   | `utils/` | Shared utilities (mongoUtils, notificationUtils, swaggerUtils, etc.) |
   | `config.json` | Runtime config (strict_schema: true) |
   | `package.json` | npm dependencies |

5. **Building Docker images** — list each image and its Dockerfile, say that the *Build Component Images* workflow publishes them from `dockerbuild-config.yaml` when a pull request merges, and show the local build command (`python scripts/images.py build {image}`). Follow the section in any existing `source/*/README.md`.

6. **Running locally** (optional guidance) — briefly describe how a developer could run a single microservice locally for testing with a local MongoDB instance.

---

## Step 9 — Summary

Tell the user what was created, what they need to do next:

1. **Test results**: the API tests and each conformance kit, with the numbers, and anything that was not run
2. **Deploy**: `helm install r1 charts/{ComponentName}/ -n components`
3. **Verify**: `kubectl get components -n components` — expect `DEPLOYMENT_STATUS: Complete`

---

## Key Rules

- **Never** hardcode the Helm release name in templates. Always use `{{.Release.Name}}`.
- **Always** put the `oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}` label on every Kubernetes resource.
- **Follow the spec**: The mandatory/optional distinction in `exposedAPIs[].required` must be respected — always implement `required: true` APIs, always ask about `required: false` APIs.
- **Security API** (`securityFunction.exposedAPIs`) is always implemented — use the existing shared role management implementation images unless the user wants custom ones.
- **OpenAPI spec URLs**: Get them from `exposedAPIs[].specification[0].url` in the specification YAML. The swagger spec must be downloaded and saved as `api/swagger.yaml` in each microservice.
- **Naming consistency**: The Kubernetes service name for each API becomes the hostname for inter-service communication. It must match the `implementation` field in the Component CRD and the selector in the Service template.
- **Images**: Publish images through `dockerbuild-config.yaml` and the *Build Component Images* workflow, not by hand. Never reuse an existing image tag — bump the `version` instead.
