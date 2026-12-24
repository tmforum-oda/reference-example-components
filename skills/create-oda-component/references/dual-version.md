# v4 + v5 side by side, or v5 only

For an Open API that TM Forum publishes at both v4 and v5, Step 2b offers three modes.
The design is the one Product Catalog uses for TMF620 (#87):

- one MongoDB store in the **v5 format**;
- the v4 service translates at its persistence boundary;
- the v5 service reads and writes the store as it is.

The shared rules are in `specs/92-dual-version-openapi-skills/spec.md` §3, and the
generators are in the dual-version skills. This file covers what create-oda-component
writes itself.

| Mode | Source | Chart |
| --- | --- | --- |
| `v4` | `{x}V4Microservice` (Step 4a) | deployment and service `{x}v4`; one `specification[]` entry |
| `dual` | `{x}V4Microservice`, `{x}V5Microservice`, `shared/{tmfxxx}-compat` | `{x}v4` and `{x}v5`; two `specification[]` entries; `component.{tmfxxx}v5.enabled` |
| `v5` | `{x}V5Microservice` only | `{x}v5`; one `specification[]` entry |

`{x}` is the service prefix, for example `partymanagementapi`. A qualifying API is named
`…v4` even in `v4` mode, so adding v5 later needs no rename release.

## Which APIs qualify

Always run `find-tmf-api-versions`, never use a list from memory. An API qualifies when:
- it is published at v4 (Swagger 2.0) and at v5 (OpenAPI 3);
- it is a core exposed API;
- it is not TMF672 (the Canvas needs it at v5), TMF669 (a security API), MCP or metrics.

## Source

- **`dual`:** build the matrix with `build-tmf-compatibility-matrix` and review it. Then run
  `implement-dual-version-api` in greenfield dual mode: compat package, `apply_v4.py`,
  `make_v5.py --compat` and `apply_chart.py`. Its migration finds nothing to convert in a new
  database.
- **`v5`:** run `make_v5.py --spec <v5 OAS> --out source/<C>/{x}V5Microservice/implementation --api
  {TMFXXX}`, with no `--compat`. It has `/hub` and events, so the metrics listener works.
- **Initialization Job:** it registers the metrics listener on v4 for `dual`, and on v5 for
  `v5`. It reads the API URL from an env var that the chart sets, never a hard-coded service
  name:

  ```js
  const url = process.env.{TMFXXX}_V4_API_URL + '/hub';   // or _V5_ in v5 mode
  ```

  In `v5` mode the body needs `"@type": "Hub"` as well, because the v5 `Hub_FVO` requires it.
  Without it the v5 API answers 400, the Job retries forever, and no business event is
  counted. The component still reaches `Complete`, so check the counter.

## Chart: the exposed API in `dual` mode

```yaml
    - name: {apiname}
      # One entry per version: the Canvas makes one ExposedAPI per entry,
      # <component>-{apiname}-v4 and -v5, with that entry's fields.
      specification:
      - url: "{v4 spec url}"
        version: v{v4 minor}
        apiType: openapi
        implementation: {{.Release.Name}}-{x}v4
        path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPath}/v4
        developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPath}/v4/docs
        port: 8080
      {{- if .Values.component.{tmfxxx}v5.enabled }}
      - url: "{v5 OAS url, pinned to a commit}"
        version: v{v5 minor}
        apiType: openapi
        implementation: {{.Release.Name}}-{x}v5
        path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPath}/v5
        developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPath}/v5/docs
        port: 8080
      {{- end }}
      id: {TMFXXX}
      gatewayConfiguration:
        # ... as for any API; both versions share it
```

The Component v1 CRD requires `apiType`, `implementation`, `path` and `port` either all at
the root or all in each `specification[]` entry. With two versions they go in the entries.
In `v5` mode, keep only the v5 entry.

## Chart: everything else

- **`values.yaml`:**

  ```yaml
  component:
    {tmfxxx}v5:
      enabled: true      # off: v4 only, data still stored in the v5 format
  api:   { image: {ns}/{x}:1.0.0,   versionLabel: {x}-1.0.0 }
  apiv5: { image: {ns}/{x}v5:1.0.0, versionLabel: {x}v5-1.0.0 }
  ```

- **`deployment-{x}v5.yaml` and `service-{x}v5.yaml`:** copies of the v4 ones with
  `{x}v5`, wrapped in `{{- if .Values.component.{tmfxxx}v5.enabled }}`. Point the startup
  probe at the API root (`…/v5`), which the v5 service answers with its entry point.
- **Both deployments:** add
  `METRICS_COMPATIBILITY_URL=http://{{.Release.Name}}-{{.Values.component.name}}-sm:4000/compatibility`.
- **The init Job:** add `{TMFXXX}_V4_API_URL` (or `_V5_`) with
  `http://{{.Release.Name}}-{x}v4:8080/{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPath}/v4`.
- **README:** a "{TMFXXX} v4 and v5" section with what each version serves, the switch,
  and the compatibility counter. Add the changelog line.
- **The architecture diagram:** draw one row per `specification[]` entry.

## Checks (Step 6b)

```bash
helm template r1 charts/<C> | grep -c "kind: Component"                     # renders
helm template r1 charts/<C> --set component.{tmfxxx}v5.enabled=false        # v4 only
helm template r1 charts/<C> --set component.MCPServer.enabled=true          # every exposed API has specification
```

Then the unit tests, and the BDD suite (`generate-dual-version-bdd-tests`) on docker-compose.

## If the dual-version skills aren't installed

Say so once, then generate every API at the version its component specification names.
Skip Step 2b, the `…v4` naming and everything in this file. The rest of the skill is
unchanged.
