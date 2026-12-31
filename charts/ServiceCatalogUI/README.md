# Service Catalog UI

A web interface for viewing and editing everything in a [Service Catalog Management](../ServiceCatalogManagement/) component (TMFC006), and for creating its permission sets. The source code, and the interface's known limits, are described in [../../source/ServiceCatalogUI](../../source/ServiceCatalogUI/).

It is a **solution component**: an ODA Component that TM Forum has no specification for. It has the id `SOL-ServiceCatalogUI` in place of a TMFC number, and follows the same model as the standard components:

- It declares the TMF633, TMF657 and TMF672 APIs of a Service Catalog Management component as [dependent APIs](#dependent-apis), and the Canvas gives it their addresses.
- It is published on the Canvas gateway, with an [ExposedUI](#exposedui) resource where the Canvas has one.
- It declares its [metrics](#metrics-and-traces), and sends traces to the Canvas.
- The Canvas creates the [role](#who-can-use-it) that people need to open it.

You can also [install it without a Canvas](#without-an-oda-canvas).

## Installation

This installs the interface on an ODA Canvas on `localhost`, next to a Service Catalog Management component with [`security.authorization.mode=enforce`](../ServiceCatalogManagement/README.md#role-based-access) and chart 1.1.0 or later:

```
helm install scui oda-components/servicecatalogui -n components \
  --set signIn.issuer=http://localhost:8083/auth/realms/odari \
  --set signIn.internalUrl=http://canvas-keycloak.canvas.svc.cluster.local:8083/auth/realms/odari \
  --set-string 'podAnnotations.traffic\.sidecar\.istio\.io/excludeOutboundPorts=8083'
```

The addresses above are those of the reference Canvas, which has Keycloak. [Any OpenID Connect provider](#identity-provider) works.

On a Canvas with the [ExposedUI](#exposedui) resource, leave out the `signIn` settings. Then connect its [dependent APIs](#dependent-apis), and open https://localhost/scui-servicecatalogui/ui/.

Without `signIn.issuer` there is no sign-in, so anyone who can reach the gateway can change the catalog and its roles. Set `gateway.enabled=false` in that case.

## Dependent APIs

The component stays at `In-Progress-DepApi` until the Canvas has resolved all three APIs. How that happens depends on the dependency operator of the Canvas:

| Operator | What to do |
|---|---|
| [Keycloak authorization](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP005-Dependency-Management/dependency-management-using-keycloak-authorization) | In Keycloak, open the client named after this component, such as `scui-servicecatalogui`. Under **Service account roles**, assign a role of the Service Catalog Management component that it should work with. Remove the role to disconnect it. |
| [Simple](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP005-Dependency-Management/simple-dependency-management) | Nothing. It takes the first API that matches, which can belong to another component if there are several. |

Any role connects the interface. It calls the APIs with the token of the person who is signed in, never with its own service account, so choose a role that grants nothing, without a permission set.

- The interface refuses to work if the three APIs belong to different components, because the permissions of one would then decide what people may do in another.
- It checks the addresses every 10 seconds. When it loses one it says that it is not connected, and `kubectl logs` says which API is missing.

## ExposedUI

`ExposedUI` is a proposed addition to the ODA Canvas, with an operator in [TMFOP013-User-Interface-Exposure](https://github.com/LesterThomas/TMFOP013-User-Interface-Exposure). On a Canvas that has it, this chart declares an `ExposedUI` named `<component name>-ui`, and the Canvas publishes the interface, creates its client at the identity provider and gives it the client's secret. You don't create a client or set `signIn` values, and everything is removed with the release:

```
kubectl get exposeduis -n components
```

On other Canvases, or with `exposedUI.enabled=false`, the chart publishes the interface with its own VirtualService, and sign-in is set up as described next. The chart decides this at each install or upgrade, so upgrade the release after adding the operator to a Canvas.

## Sign-in without ExposedUI

People can sign in with any OpenID Connect provider and see only what their role allows. The provider needs a client for the interface, with the redirect address `<publicUrl><basePath>/auth/callback` and the post logout redirect address `<publicUrl><basePath>/`.

- `signIn.issuer` must be the address that browsers use, and an issuer that the component accepts.
- `podAnnotations` is for namespaces with Istio sidecars, which otherwise change the host name in calls. Some providers put that name in their tokens, such as Keycloak inside the cluster.
- Use an `https` `signIn.publicUrl` for anything other than `localhost`. The session cookie is then only sent over HTTPS.
- Sessions are kept in memory, so a restart signs everyone out, and the interface runs as one replica.

The interface can then also show an [API log](../../source/ServiceCatalogUI/README.md#api-log) of its calls to the identity provider and the component.

### Who can use it

People need the role `catalogUIUser` on the interface's own client at the identity provider, such as `scui-servicecatalogui`. The Canvas creates the role, and you assign it to people or groups. It only opens the interface: what they may do there comes from their roles in the Service Catalog Management component. Set `security.userRole` to an empty value to let in everyone who can sign in.

Someone without permission in the component sees that, and not an error. This covers a `403`, and also the `401` that a component answers when someone has no role in it, because the identity provider can leave it out of their token. An expired token still leads to signing in again.

A token can hold all of a person's roles, also those for other components. Keycloak does that by default. To limit it there, turn off **Full scope allowed** in the client that people sign in with, such as `scui-servicecatalogui-ui`, and add the roles of the component and `catalogUIUser` to its scope.

The role is checked at sign-in and each time that the token is renewed.

## Identity provider

The interface uses only what OpenID Connect and OAuth 2.0 standardize, so it works with any provider, such as Keycloak or Microsoft Entra ID. What differs between them comes from the Canvas:

- **The addresses, and the client to sign in with:** from the Secret that belongs to the `ExposedUI`, or from the `signIn` values and the provider's discovery document.
- **The claim that holds the roles:** from `roles_claim` in the ConfigMap `<component name>-identity`, which the Canvas's [Identity Config operator](https://github.com/tmforum-oda/oda-canvas/pull/768) writes. The interface looks for it in the ID token and in the access token. On a Canvas that does not write it, set `security.rolesClaim`. For Keycloak that is `resource_access.<component name>.roles`. **Until one of them is there, nobody can open the interface**, unless `security.userRole` is empty.

Some providers need more in `signIn.scope`: `offline_access` to renew a sign-in, with `signIn.prompt=consent` if the provider follows OpenID Connect strictly there, or a scope for the components that the interface calls. It has not been tested with Entra ID itself, only with Keycloak and with a stand-in that follows the standards.

## Metrics and traces

The component declares its metrics as a management API at `/<component name>/metrics`, on port 4000. The Canvas has Prometheus collect them.

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `servicecatalogui_sign_ins_total` | Counter | `result`: `succeeded`, `without_role`, `failed` | Sign-ins |
| `servicecatalogui_refused_calls_total` | Counter | `by`: `interface`, `component`; `api` | Calls that a role or token did not allow |
| `servicecatalogui_api_call_duration_seconds` | Histogram | `api`, `method`, `status` | How long the component's APIs took. Status 0 means no answer |
| `servicecatalogui_connected` | Gauge | | 1 if all the dependent APIs are resolved |
| `servicecatalogui_sessions` | Gauge | | People who are signed in |

The usual Node.js process metrics are included. No label names a person or a resource. Like the metrics of the other reference components, the Canvas also publishes them on its gateway, without a sign-in.

Each request from a browser starts a trace, which continues into the identity provider and the Service Catalog Management component with B3 headers. Traces go to the OpenTelemetry collector at `tracing.url`, and hold no tokens, ids or names. Set `tracing.enabled=false` on a Canvas without a collector.

## Uninstalling

The Canvas deletes the component's client at the identity provider with it, along with the role `catalogUIUser` and the role that connects its dependent APIs. After installing it again, assign both once more. An upgrade keeps them.

## Without an ODA Canvas

```
helm install scui oda-components/servicecatalogui -n components \
  --set component.enabled=false --set gateway.enabled=false \
  --set catalog.releaseName=r1 --set signIn.publicUrl=http://localhost:8080
kubectl port-forward -n components svc/scui-svcatui 8080:8080
```

Then open http://localhost:8080. The interface builds the addresses of the APIs from the release name of the component, or takes them from `catalog.urls`.

## Configuration

| Variable Name | Default | Explanation |
|---|---|---|
| `image` | `tmforumodacanvas/servicecatalogui:1.13.0` | Docker image |
| `component.enabled` | `true` | Installs it as an ODA Component. The `catalog` values are only used without it |
| `component.id`, `component.name` | `SOL-ServiceCatalogUI`, `servicecatalogui` | Identity of the solution component |
| `security.canvasSystemRole` | `canvasRole` | Role that the Canvas creates for its own use |
| `security.userRole` | `catalogUIUser` | Role that people need to use the interface. Empty lets in everyone who can sign in |
| `security.rolesClaim` | from the Canvas | Claim that holds the roles of the interface's own client, if the Canvas does not say |
| `security.identityConfigMapName` | `<component name>-identity` | ConfigMap where the Canvas says it |
| `metrics.port` | `4000` | Port of the metrics |
| `tracing.enabled`, `tracing.url` | `true`, the collector of the Canvas observability stack | Where traces are sent, with OTLP over HTTP |
| `canvas.infoUrl` | `http://info.canvas.svc.cluster.local` | Canvas information service, which has the addresses of the dependent APIs |
| `canvas.localGatewayUrl` | `https://istio-ingress.istio-ingress.svc.cluster.local` | Used in place of `https://localhost` in those addresses, without checking the certificate |
| `gateway.enabled` | `true` | Publishes the interface with an Istio VirtualService |
| `gateway.name`, `gateway.host` | `canvas/component-gateway`, `*` | Istio Gateway and host name of that VirtualService |
| `exposedUI.enabled` | `true` | Uses the `ExposedUI` resource, if the Canvas has it, in place of that VirtualService and the other `signIn` settings |
| `exposedUI.title` | `Service Catalog` | The name that people see, for example in a portal |
| `catalog.releaseName` | `r1` | Helm release name of the component |
| `catalog.componentName` | `<releaseName>-servicecatalogmanagement` | Name of the component |
| `catalog.urls.serviceCatalog` | built from the names | Base URL of the TMF633 API |
| `catalog.urls.serviceQuality` | built from the names | Base URL of the TMF657 API |
| `catalog.urls.permissions` | built from the names | Base URL of the TMF672 API |
| `signIn.issuer` | empty | Issuer of the identity provider, exactly as its tokens have it. Empty means no sign-in |
| `signIn.internalUrl` | the issuer | The issuer at the address where the pod reaches it |
| `signIn.endpoints.authorization`, `.token`, `.endSession` | from the discovery document | Addresses of the identity provider, if the ones in that document do not work from the pod. Set the first two together |
| `signIn.publicUrl` | `https://localhost` | Where browsers reach the interface, without `basePath` |
| `signIn.clientId` | `service-catalog-ui` | Client that people sign in with |
| `signIn.clientSecretName` | empty | Secret with the key `client-secret`, if that client is confidential |
| `signIn.scope` | `openid profile` | What to ask for at sign-in. Also used with an `ExposedUI` |
| `signIn.prompt` | empty | `consent` for a provider that only gives refresh tokens after asking the person. Also used with an `ExposedUI` |
| `signIn.componentClientId` | the component's name | What the component's tokens have as their audience |
| `podAnnotations` | empty | Annotations on the pod |
| `basePath` | `/<component name>/ui`, or the root without a Canvas | Path to serve the interface under |
| `service.type` | `ClusterIP` | Kubernetes Service type |
| `service.port` | `8080` | Service port |
| `resources` | see `values.yaml` | Container resource requests and limits |
