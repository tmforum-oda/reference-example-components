# Service Catalog UI Source Code

A web interface for the [TMFC006 Service Catalog Management](../ServiceCatalogManagement/) reference component. To install it, see the Helm chart at [../../charts/ServiceCatalogUI](../../charts/ServiceCatalogUI/).

It is a solution component of its own, which only talks to the Service Catalog Management component's Open APIs. It stores nothing itself.

## What it does

| Area | Resources | API | Operations |
|---|---|---|---|
| Catalog map | How catalogs, categories, candidates and specifications connect | TMF633 | View |
| Catalog | `serviceCatalog`, `serviceCategory`, `serviceCandidate`, `serviceSpecification` | TMF633 | View, create, edit, delete |
| Service levels | `serviceLevelObjective`, `serviceLevelSpecification` | TMF657 | View, create, edit, delete |
| Jobs | `importJob`, `exportJob` | TMF633 | View, create, delete (the API has no update) |
| Access | `permissionSpecificationSet` | TMF672 | View, create, edit, delete |

Event subscriptions (`/hub`) and the optional TMF701 Process Flow API are not included.

## How it works

`serviceCatalogUIMicroservice/implementation/` contains:

| Folder | Description |
|---|---|
| `server/` | A Node.js server. Its only npm dependencies are for metrics (`metrics.js`) and traces (`tracing.js`). It serves the pages and forwards `/api/catalog`, `/api/quality` and `/api/permissions` to the component, so the browser needs no CORS configuration. Only the resources in the table above are forwarded. |
| `web/` | The React pages, built with Vite. |
| `test/` | Unit tests for the forms, characteristics, permission sets, catalog map, server, sign-in, API log, metrics, traces and About page. |

**The Canvas provides the addresses.** When `CANVAS_INFO_URL` is set, `server/dependencies.js` reads the addresses of the component's APIs from the Canvas information service, and keeps following them. They must all belong to one component. Without it, they are built from the component's name.

**Forms follow the API.** The forms for TMF633 and TMF657 resources are generated in the browser from the `api-docs` that the running component publishes, using the `<Resource>_Create` and `<Resource>_Update` definitions. A field added to the component's `swagger.yaml` appears without a change here. `web/src/resources.js` holds the labels and list columns.

**Edits send only what changed.** The API merges a PATCH field by field and refuses `null`, so a field is cleared by sending its empty value.

## Characteristics

A specification shows each characteristic as one row: its name, the values it can have and the default. The usual case, exactly one value, is not mentioned. Anything else is, such as “Optional” or “1 to 5 values”.

When editing, each characteristic has a control that follows from its definition:

| Characteristic | Control for the default |
|---|---|
| Boolean | Yes, No or No default |
| List of values | A menu, or checkboxes if a service can have several values |
| One listed value | A field for that value, because it is the only one possible |
| Range | A number field with its unit, checked against the range |
| No listed values | A text, number or date field |

**Definition** holds the name, type, allowed values and number of values. The value of a characteristic for one customer belongs to the service that is ordered, so it is not in the catalog.

- A default for a characteristic without listed values is stored with `extensible: true`. Without that, it would be the only value allowed.
- A characteristic that the short form cannot hold, such as one with an unknown `valueType`, two ranges or different units, gets the form generated from the API instead. The page that shows it adds the attributes that have no short form.
- A characteristic is only checked if it was changed, so older data does not block other edits.

`web/src/characteristics.js` holds these rules.

## About page

**Help**, at the top of the menu, opens a page that describes the component, each of its TM Forum Open APIs and each resource in them. It leaves out the Party Role Management API (TMF669), which the component only keeps for backwards compatibility. It appears on top of the current page, so a form that is being filled in is kept. The **?** next to a title or a field opens the same page at the topic that explains it.

The text is in `web/src/aboutTopics.js`. The tests compare it with the API descriptions of the component's services, and fail if a resource is missing or if the page names an operation or attribute that the API does not have. They need the rest of this repository for that. The component diagram, `web/public/component-diagram.svg`, is a copy of the one in the component's chart. Copy it again when that one changes, or the tests fail.

The **Authentication** topics follow a sign-in and a call from the browser to the component. Their steps have the same numbers as the ones in `web/public/authentication-diagram.svg`, so change the two together. That file uses attributes instead of CSS, because the server's content security policy blocks styles inside an SVG that is opened on its own.

`ATTRIBUTE_TOPICS` in `aboutTopics.js` says which fields get a **?**.

## Sign-in

Sign-in is on when `OIDC_ISSUER` is set. The server then runs the OpenID Connect authorization code flow with PKCE, at any provider.

- The tokens stay in the server's memory. The browser gets a random session id in an `HttpOnly` cookie.
- The server adds the person's token to each request to the component, which does the checking. An `Authorization` header from the browser is ignored.
- The server asks the component what the person may do, with their token, and refuses the rest. This hides menus and buttons that would not work. The entry points of the TMF633, TMF657 and TMF672 APIs list the operations that a token allows, which needs Service Catalog Management chart 1.0.12 or later. Upgrade the component first: the TMF657 API of an older chart checks no tokens, so everyone who signs in could then change service levels.
- If the component does not say what the person may do, everything is refused. If its access checks are off, its entry points list everything, and so does the interface.
- Only the component's administrator role can change permission sets. Others see the sets of their own roles.
- Signing out also ends the session at the identity provider, if it has an address for that.

## API log

**Show API log**, under the signed-in person's name, opens a panel with the calls that the interface's server made to the identity provider and the component for that person:

- being sent to the identity provider's sign-in page, and each token that it issued, renewed or refused to renew
- each call to the component, with its result and how long its token was still valid
- each call that the component rejected, with the component's reason
- each call that the interface stopped itself because the role does not allow it

Each call shows the name of the component and the full address that the server called. On a Canvas on `localhost`, that is the gateway's address inside the cluster and not the one that a browser uses. A long name or address is shortened in the table, and shown in full when you point at it.

Tokens are numbered, so that you can see which one a call used. Pointing at the token's remaining time shows the current access token's header and claims, decoded. Pointing at the name of a field says what it means. Its signature stays on the server, so what the browser gets cannot be used as a token. The tokens themselves, sign-in codes and request bodies are not recorded.

The interface normally renews a token 30 seconds before it expires, so the component never sees an expired one. To see the component reject a token:

1. Turn on **Let tokens expire**. It applies to your own session only.
2. Wait until the panel says that the token has been expired for more than 5 seconds, which is how long the component still accepts it.
3. Select **Call the component**. The log shows the 401, the renewal with the refresh token, and the same call accepted with the new token. The first call that the component rejects is usually the one for its entry point, which the interface reads again when its last answer is more than 10 seconds old.

If the component accepts a token that expired more than 10 seconds ago, it is not checking tokens, and the interface turns the setting off again.

The log is kept in the server's memory with the session, and holds the newest 300 calls. It ends at sign-out, so signing out is not in it. It does not include calls that the component makes itself, such as fetching the identity provider's keys. Without sign-in there is no log.

## Permission sets

The access table writes one permission for each resource the role may use:

- `function` is the resource's class name, such as `ServiceCatalog`.
- `action` is `Read` or `ReadWrite`.
- Permissions on every resource except jobs also carry a characteristic named `organizationId`. Its values are the ids of the organizations whose catalogs the role covers, or `*` for all of them. The form lists the organizations that own a catalog, which are the ones a catalog names in `relatedParty` with the role `Owner` and the `@referredType` `Organization`.

```json
{
  "@type": "PermissionSpecificationSet",
  "name": "partner-viewer",
  "involvementRole": "partner-viewer",
  "permissionSpecification": [{
    "@type": "PermissionSpecification",
    "name": "partner-viewer:ServiceCatalog:Read",
    "function": "ServiceCatalog",
    "action": "Read",
    "specificationCharacteristic": [{
      "@type": "CharacteristicSpecification",
      "name": "organizationId",
      "valueType": "string",
      "characteristicValueSpecification": [
        { "@type": "StringCharacteristicValueSpecification", "valueType": "string", "value": "example-partner" }
      ]
    }]
  }]
}
```

The component enforces these permissions when its chart is installed with `security.authorization.mode=enforce`. Its [README](../ServiceCatalogManagement/README.md#role-based-access) describes the rules.

## Known limits

- **Without `OIDC_ISSUER` there is no sign-in.** Anyone who can open the interface can then change the catalog and its roles. The server passes on an `Authorization` header if it receives one, so an authenticating proxy can be placed in front of it instead.
- Sessions are in memory, so a restart signs everyone out and only one replica can run.
- **Service Catalog Management chart 1.0.4 cannot update or delete TMF633 or TMF657 resources.** Its services fail on those requests. The interface reports the failure and nothing is saved.
- **`permissionspecapi` 1.0.0 cannot change the permissions inside a stored set.** Version 1.0.1, which the Service Catalog chart uses from 1.0.9, can. The older one refuses them with a 400 response. The set's name, role and description can be changed, and the interface offers to save the form as a new set.
- The access pages need the component's TMF672 API (`permissionspec.enabled=true`, the default).
- Lists are loaded in full, which suits a reference catalog rather than a very large one.

## Configuration

| Environment variable | Default | Description |
|---|---|---|
| `CANVAS_INFO_URL` | empty | Canvas information service. With it, the addresses come from the Canvas, and the next five variables are not used |
| `CATALOG_RELEASE_NAME` | `r1` | Helm release of the component |
| `CATALOG_COMPONENT_NAME` | `<release>-servicecatalogmanagement` | Name of the component |
| `SERVICE_CATALOG_URL` | `http://<release>-svcatapi:8080/<component>/tmf-api/serviceCatalogManagement/v4` | TMF633 base URL |
| `SERVICE_QUALITY_URL` | `http://<release>-svcqualapi:8080/<component>/tmf-api/serviceQualityManagement/v4` | TMF657 base URL |
| `PERMISSIONS_URL` | `http://<release>-permissionspecapi:8080/<component>/rolesAndPermissionsManagement/v5` | TMF672 base URL |
| `COMPONENT_NAME` | empty | The interface's own component name. Required with `CANVAS_INFO_URL` |
| `LOCAL_GATEWAY_URL` | empty | Used in place of `localhost` addresses from the Canvas, without checking the certificate |
| `OIDC_ISSUER` | empty | Issuer of the identity provider, exactly as its tokens have it. Empty means no sign-in |
| `OIDC_INTERNAL_URL` | the issuer | The issuer at the address where the server reaches it |
| `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_END_SESSION_ENDPOINT` | from `<issuer>/.well-known/openid-configuration` | Addresses of the provider. Set the first two together |
| `OIDC_CLIENT_ID` | `service-catalog-ui` | Client that people sign in with |
| `OIDC_CLIENT_SECRET` | empty | Its secret, if it is confidential |
| `OIDC_SCOPE` | `openid profile` | What to ask for at sign-in |
| `OIDC_PROMPT` | empty | `consent` for a provider that only gives refresh tokens after asking the person |
| `PUBLIC_URL` | required with sign-in | Where browsers reach the interface, without `BASE_PATH` |
| `CATALOG_CLIENT_ID` | the component's name | What the component's tokens have as their audience |
| `REQUIRED_ROLE` | empty | Role that people need to use the interface |
| `IDENTITY_DIR` | `/var/run/config/identity` | Directory with the identity settings of the Canvas. The file `roles_claim` names the claim that holds the roles, with dots for nested claims |
| `ROLES_CLAIM` | the setting of the Canvas | Overrides that file |
| `METRICS_PORT`, `METRICS_PATH` | none, `/metrics` | Where metrics are served. Without a port there are none |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | empty | Where traces are sent. Empty means no traces |
| `BASE_PATH` | empty | Path the interface is served under |
| `PORT` | `8080` | Port the server listens on |

## Running it locally

You need Node.js 22 or later, and the component's APIs reachable from your machine. Set the three URL variables to where they run, then:

```bash
cd serviceCatalogUIMicroservice/implementation
npm ci
npm test
npm run build
npm start
```

The interface is then at `http://localhost:8080`. While changing the pages, keep `npm start` running and use `npm run dev` in a second terminal.

## Building the Docker image

The [Build Component Images](../../.github/workflows/build-images.yml) workflow builds `tmforumodacanvas/servicecatalogui` from `svcatui-dockerfile`. To publish a change, bump the image's `version` in [`dockerbuild-config.yaml`](../../dockerbuild-config.yaml) and in the chart's `values.yaml`. To build it locally, run this from the repository root:

```bash
python scripts/images.py build servicecatalogui
```
