# Product Catalog UI Source Code

A web interface for viewing and editing a product catalog: what is sold, at what price, and what each product consists of. It also shows the services behind the products. To install it, see the Helm chart at [../../charts/ProductCatalogUI](../../charts/ProductCatalogUI/).

It is a solution component of its own, which only talks to the Open APIs of the components in the table. It stores nothing itself. The `create-ui-component` skill generated it, based on the [Service Catalog UI](../ServiceCatalogUI/).

## What it does

| Component | API | Resource | Operations |
|---|---|---|---|
| Product Catalog | TMF620 | `productCatalog` | View, create, edit, delete |
| Product Catalog | TMF620 | `category` | View, create, edit, delete |
| Product Catalog | TMF620 | `productOffering` | View, create, edit, delete |
| Product Catalog | TMF620 | `productOfferingPrice` | View, create, edit, delete |
| Product Catalog | TMF620 | `productSpecification` | View, create, edit, delete |
| Service Catalog Management | TMF633 | `serviceCatalog` | View |
| Service Catalog Management | TMF633 | `serviceCategory` | View |
| Service Catalog Management | TMF633 | `serviceCandidate` | View |
| Service Catalog Management | TMF633 | `serviceSpecification` | View |

Event subscriptions (`/hub`) are not included.

Each component checks the token of the person when it is installed with `security.authorization.mode=enforce`, and the interface then only shows what their roles allow. Without that setting, everyone who may open the interface can do everything in the table.

## How it works

`productCatalogUIMicroservice/implementation/` contains:

| Path | Description |
|---|---|
| `ui.config.json` | **What this interface is**: its components and their APIs, resources, list columns, menu, map and help texts. Most changes only need this file. The `create-ui-component` skill describes it |
| `api-docs/` | A copy of the parts of each API's description that the forms need. It is used when the component does not publish its own |
| `server/` | A Node.js server. It serves the pages, signs people in, and forwards `/api/<API>/<resource>` to the component. Only the resources and operations in `ui.config.json` are forwarded |
| `web/` | The React pages, built with Vite |
| `test/` | Unit tests. `config.test.js` compares `ui.config.json` with the API descriptions and with the chart |

- **The Canvas provides the addresses.** When `CANVAS_INFO_URL` is set, `server/dependencies.js` reads the addresses of the dependent APIs from the Canvas information service, and keeps following them. If one component is not connected, the others still work.
- **Forms follow the API.** They are generated in the browser from the `api-docs` that each running component publishes, so a field that is added there appears without a change here.
- **Resources can refer to each other across components.** A field named after a listed resource, such as `serviceSpecification`, gets a menu to choose one, and its page links to it.
- **Edits send only what changed.** The APIs merge a PATCH field by field, so a field is cleared by sending its empty value.

If you add or remove an API, change the dependent APIs in `charts/ProductCatalogUI/templates/component-productcatalogui.yaml` too. The tests compare the two.

## Sign-in

Sign-in is on when `OIDC_ISSUER` is set. The server then runs the OpenID Connect authorization code flow with PKCE, at any provider, and keeps the tokens in memory. The browser gets a random session id in an `HttpOnly` cookie. The server adds the person's token to each request, so every component in the table receives it.

**Show API log**, under the signed-in person's name, lists the calls that the server made to the identity provider and the components for that person. It holds the newest 300 calls until sign-out, without tokens or request bodies.

## Known limits

- **Without `OIDC_ISSUER` there is no sign-in**, and anyone who can open the interface can change everything that the components let them.
- Sessions are in memory, so a restart signs everyone out and only one replica can run.
- Lists are loaded in full, which suits reference data rather than a large inventory.

## Configuration

| Environment variable | Default | Description |
|---|---|---|
| `CANVAS_INFO_URL` | empty | Canvas information service. With it, the addresses come from the Canvas, and `UPSTREAMS` is not used |
| `UPSTREAMS` | empty | Without a Canvas: the components and the base URLs of their APIs, as JSON |
| `COMPONENT_NAME` | empty | The interface's own component name. Required with `CANVAS_INFO_URL` |
| `LOCAL_GATEWAY_URL` | empty | Used in place of `localhost` addresses from the Canvas, without checking the certificate |
| `OIDC_ISSUER` | empty | Issuer of the identity provider, exactly as its tokens have it. Empty means no sign-in |
| `OIDC_INTERNAL_URL` | the issuer | The issuer at the address where the server reaches it |
| `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_END_SESSION_ENDPOINT` | from `<issuer>/.well-known/openid-configuration` | Addresses of the provider. Set the first two together |
| `OIDC_CLIENT_ID` | `productcatalogui` | Client that people sign in with |
| `OIDC_CLIENT_SECRET` | empty | Its secret, if it is confidential |
| `OIDC_SCOPE` | `openid profile` | What to ask for at sign-in |
| `OIDC_PROMPT` | empty | `consent` for a provider that only gives refresh tokens after asking the person |
| `PUBLIC_URL` | required with sign-in | Where browsers reach the interface, without `BASE_PATH` |
| `REQUIRED_ROLE` | empty | Role that people need to use the interface |
| `IDENTITY_DIR` | `/var/run/config/identity` | Directory with the identity settings of the Canvas. The file `roles_claim` names the claim that holds the roles, with dots for nested claims |
| `ROLES_CLAIM` | the setting of the Canvas | Overrides that file |
| `METRICS_PORT`, `METRICS_PATH` | none, `/metrics` | Where metrics are served. Without a port there are none |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | empty | Where traces are sent. Empty means no traces |
| `BASE_PATH` | empty | Path the interface is served under |
| `PORT` | `8080` | Port the server listens on |

## Running it locally

You need Node.js 22 or later, and the components' APIs reachable from your machine. Change the addresses to where they run:

```bash
cd productCatalogUIMicroservice/implementation
npm ci
npm test
npm run build
export UPSTREAMS='{"productcatalogmanagement": {"component": "r1-productcatalogmanagement", "apis": {"tmf620v5": "http://localhost:8081/r1-productcatalogmanagement/tmf-api/productCatalogManagement/v5"}}, "servicecatalogmanagement": {"component": "r1-servicecatalogmanagement", "apis": {"tmf633": "http://localhost:8082/r1-servicecatalogmanagement/tmf-api/serviceCatalogManagement/v4"}}}'
npm start
```

The interface is then at `http://localhost:8080`. While changing the pages, keep `npm start` running and use `npm run dev` in a second terminal.

## Building the Docker image

The [Build Component Images](../../.github/workflows/build-images.yml) workflow builds the image from `productcatalogui-dockerfile`. To publish a change, bump the image's `version` in [`dockerbuild-config.yaml`](../../dockerbuild-config.yaml) and in the chart's `values.yaml`. To build it locally, run this from the repository root:

```bash
python scripts/images.py build productcatalogui
```
