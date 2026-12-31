# Product ordering UI

A web interface for placing product orders, with a view of the product catalog, the service catalog and both inventories. The source code, and the interface's known limits, are described in [../../source/ProductOrderCaptureUI](../../source/ProductOrderCaptureUI/).

It is a **solution component**: an ODA Component that TM Forum has no specification for. It has the id `SOL-ProductOrderCaptureUI` in place of a TMFC number, and follows the same model as the standard components. The Canvas gives it the addresses of its dependent APIs, publishes it on the gateway, collects its [metrics](#metrics-and-traces) and creates the [role](#who-can-use-it) that people need to open it.

Each component checks the token of the person when it is installed with `security.authorization.mode=enforce`, and the interface then only shows what their roles allow. Without that setting, everyone who may open the interface can do everything in the table.

## Installation

Install the components first. On a Canvas with the [ExposedUI](https://github.com/LesterThomas/TMFOP013-User-Interface-Exposure) resource:

```
helm install ui oda-components/productordercaptureui -n components
```

The Canvas then publishes the interface and sets up its sign-in. On other Canvases, the chart publishes it with an Istio VirtualService, and you set up sign-in yourself. This is for a Canvas on `localhost`:

```
helm install ui oda-components/productordercaptureui -n components \
  --set signIn.issuer=http://localhost:8083/auth/realms/odari \
  --set signIn.internalUrl=http://canvas-keycloak.canvas.svc.cluster.local:8083/auth/realms/odari \
  --set-string 'podAnnotations.traffic\.sidecar\.istio\.io/excludeOutboundPorts=8083'
```

It needs a client at the identity provider, named `productordercaptureui`, with the redirect address `https://localhost/ui-productordercaptureui/ui/auth/callback` and the post logout redirect address `https://localhost/ui-productordercaptureui/ui/`.

Without `signIn.issuer` there is no sign-in, so anyone who can reach the gateway can change the data. Set `gateway.enabled=false` in that case.

The addresses above are those of the reference Canvas, which has Keycloak. [Any OpenID Connect provider](#identity-provider) works.

Then connect the [dependent APIs](#dependent-apis), and open https://localhost/ui-productordercaptureui/ui/.

## Dependent APIs

| Name | API | Component |
|---|---|---|
| `productorderingmanagement` | TMF622 | Product Order Capture and Validation (TMFC002) |
| `productcatalogmanagement` | TMF620 | Product Catalog (TMFC001) |
| `productinventorymanagement` | TMF637 | Product Inventory (TMFC005) |
| `servicecatalogmanagement` | TMF633 | Service Catalog Management (TMFC006) |
| `serviceinventorymanagement` | TMF638 | Service Inventory (TMFC008) |

The component stays at `In-Progress-DepApi` until the Canvas has resolved all of them. How that happens depends on the dependency operator of the Canvas:

| Operator | What to do |
|---|---|
| [Keycloak authorization](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP005-Dependency-Management/dependency-management-using-keycloak-authorization) | In Keycloak, open the client named after this component, such as `ui-productordercaptureui`. Under **Service account roles**, assign a role of **each** component in the table. Remove a role to disconnect that component |
| [Simple](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP005-Dependency-Management/simple-dependency-management) | Nothing. It takes the first API that matches, which can belong to another installation if there are several |

Any role connects the interface. It calls the APIs with the token of the person who is signed in, never with its own service account, so choose a role that grants nothing.

The Canvas finds an API by the address of its specification. A component that declares another address for the same API is not found: change the address in this chart's Component to match, and in `ui.config.json`.

## Who can use it

People need the role `productOrderCaptureUIUser` on the interface's own client at the identity provider, such as `ui-productordercaptureui`. The Canvas creates the role, and you assign it to people or groups. It only opens the interface. Set `security.userRole` to an empty value to let in everyone who can sign in.

Someone without permission in one of the components can still open the interface. It leaves out what they may not see and says so, and does not show an error. This covers a `403`, and also the `401` that a component answers when someone has no role in it, because the identity provider can leave it out of their token. An expired token still leads to signing in again.

A token can hold all of a person's roles, also those for other components. Keycloak does that by default. To limit it there, turn off **Full scope allowed** in the client that people sign in with, such as `ui-productordercaptureui-ui`, and add the roles of the components in the table above and `productOrderCaptureUIUser` to its scope.

The Canvas deletes that client when you uninstall the interface. After installing it again, assign this role and the ones for the dependent APIs once more. An upgrade keeps them.

## Identity provider

The interface uses only what OpenID Connect and OAuth 2.0 standardize, so it works with any provider, such as Keycloak or Microsoft Entra ID. What differs between them comes from the Canvas:

- **The addresses, and the client to sign in with:** from the Secret that belongs to the `ExposedUI`, or from the `signIn` values and the provider's discovery document.
- **The claim that holds the roles:** from `roles_claim` in the ConfigMap `<component name>-identity`, which the Canvas's [Identity Config operator](https://github.com/tmforum-oda/oda-canvas/pull/768) writes. The interface looks for it in the ID token and in the access token. On a Canvas that does not write it, set `security.rolesClaim`. For Keycloak that is `resource_access.<component name>.roles`. **Until one of them is there, nobody can open the interface**, unless `security.userRole` is empty.

Some providers need more in `signIn.scope`: `offline_access` to renew a sign-in, with `signIn.prompt=consent` if the provider follows OpenID Connect strictly there, or a scope for the components that the interface calls. It has not been tested with Entra ID itself, only with Keycloak and with a stand-in that follows the standards.

## Metrics and traces

The component declares its metrics as a management API at `/<component name>/metrics`, on port 4000.

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `productordercaptureui_sign_ins_total` | Counter | `result`: `succeeded`, `without_role`, `failed` | Sign-ins |
| `productordercaptureui_refused_calls_total` | Counter | `by`: `interface`, `component`; `api` | Calls that a role or token did not allow |
| `productordercaptureui_api_call_duration_seconds` | Histogram | `api`, `method`, `status` | How long the components' APIs took. Status 0 means no answer |
| `productordercaptureui_connected` | Gauge | `component` | 1 if the dependent APIs of that component are resolved |
| `productordercaptureui_sessions` | Gauge | | People who are signed in |

Each request from a browser starts a trace, which continues into the identity provider and the components with B3 headers. Traces go to `tracing.url`, and hold no tokens, ids or names. Set `tracing.enabled=false` on a Canvas without a collector.

## Without an ODA Canvas

```
helm install ui oda-components/productordercaptureui -n components \
  --set component.enabled=false --set gateway.enabled=false --set signIn.publicUrl=http://localhost:8080
kubectl port-forward -n components svc/ui-productordercaptureui 8080:8080
```

Then open http://localhost:8080. The interface builds the addresses of the APIs from the release names in `components`, or takes them from the `url` values.

## Configuration

| Variable Name | Default | Explanation |
|---|---|---|
| `image` | `tmforumodacanvas/productordercaptureui:1.4.0` | Docker image |
| `component.enabled` | `true` | Installs it as an ODA Component. The `components` values are only used without it |
| `component.id`, `component.name` | `SOL-ProductOrderCaptureUI`, `productordercaptureui` | Identity of the solution component |
| `security.canvasSystemRole` | `canvasRole` | Role that the Canvas creates for its own use |
| `security.userRole` | `productOrderCaptureUIUser` | Role that people need to use the interface. Empty lets in everyone who can sign in |
| `security.rolesClaim` | from the Canvas | Claim that holds the roles of the interface's own client, if the Canvas does not say |
| `security.identityConfigMapName` | `<component name>-identity` | ConfigMap where the Canvas says it |
| `metrics.port` | `4000` | Port of the metrics |
| `tracing.enabled`, `tracing.url` | `true`, the collector of the Canvas observability stack | Where traces are sent, with OTLP over HTTP |
| `canvas.infoUrl` | `http://info.canvas.svc.cluster.local` | Canvas information service, which has the addresses of the dependent APIs |
| `canvas.localGatewayUrl` | `https://istio-ingress.istio-ingress.svc.cluster.local` | Used in place of `https://localhost` in those addresses, without checking the certificate |
| `gateway.enabled` | `true` | Publishes the interface on the gateway |
| `gateway.name`, `gateway.host` | `canvas/component-gateway`, `*` | Istio Gateway and host name of the VirtualService |
| `exposedUI.enabled` | `true` | Uses the `ExposedUI` resource, if the Canvas has it, in place of that VirtualService and the other `signIn` settings |
| `exposedUI.title` | `Product ordering` | The name that people see, for example in a portal |
| `components.productordercaptureandvalidation.releaseName` | `r1` | Helm release of Product Order Capture and Validation |
| `components.productordercaptureandvalidation.componentName` | `<releaseName>-productordercaptureandvalidation` | Name of the component |
| `components.productordercaptureandvalidation.apis.tmf622.url` | built from the names | Base URL of the TMF622 API |
| `components.productcatalogmanagement.releaseName` | `r1` | Helm release of Product Catalog |
| `components.productcatalogmanagement.componentName` | `<releaseName>-productcatalogmanagement` | Name of the component |
| `components.productcatalogmanagement.apis.tmf620v5.url` | built from the names | Base URL of the TMF620 API |
| `components.productinventory.releaseName` | `r1` | Helm release of Product Inventory |
| `components.productinventory.componentName` | `<releaseName>-productinventory` | Name of the component |
| `components.productinventory.apis.tmf637.url` | built from the names | Base URL of the TMF637 API |
| `components.servicecatalogmanagement.releaseName` | `r1` | Helm release of Service Catalog Management |
| `components.servicecatalogmanagement.componentName` | `<releaseName>-servicecatalogmanagement` | Name of the component |
| `components.servicecatalogmanagement.apis.tmf633.url` | built from the names | Base URL of the TMF633 API |
| `components.serviceinventory.releaseName` | `r1` | Helm release of Service Inventory |
| `components.serviceinventory.componentName` | `<releaseName>-serviceinventory` | Name of the component |
| `components.serviceinventory.apis.tmf638.url` | built from the names | Base URL of the TMF638 API |
| `signIn.issuer` | empty | Issuer of the identity provider, exactly as its tokens have it. Empty means no sign-in |
| `signIn.internalUrl` | the issuer | The issuer at the address where the pod reaches it |
| `signIn.endpoints.authorization`, `.token`, `.endSession` | from the discovery document | Addresses of the identity provider, if the ones in that document do not work from the pod. Set the first two together |
| `signIn.publicUrl` | `https://localhost` | Where browsers reach the interface, without `basePath` |
| `signIn.clientId` | `productordercaptureui` | Client that people sign in with |
| `signIn.clientSecretName` | empty | Secret with the key `client-secret`, if that client is confidential |
| `signIn.scope` | `openid profile` | What to ask for at sign-in. Also used with an `ExposedUI` |
| `signIn.prompt` | empty | `consent` for a provider that only gives refresh tokens after asking the person. Also used with an `ExposedUI` |
| `podAnnotations` | empty | Annotations on the pod |
| `basePath` | `/<component name>/ui`, or the root without a Canvas | Path to serve the interface under |
| `service.type`, `service.port` | `ClusterIP`, `8080` | Kubernetes Service |
| `resources` | see `values.yaml` | Container resource requests and limits |
