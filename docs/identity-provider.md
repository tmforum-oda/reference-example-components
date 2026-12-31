# Settings for your identity provider

The components in this repository know only OpenID Connect, and nothing about the product behind it. They work with any identity provider that supports OpenID Connect and issues its access tokens as JWTs.

A component gets the provider's details from the Canvas: the identity operator writes a ConfigMap `<release name>-<component name>-identity` when it creates the component's client. The pods read it while they run, so it can come after the component, and a change needs no restart. Until it exists, every request with a token gets a 503 where the component checks tokens, and calls to other components have no token.

| Key of the ConfigMap | What it holds | Override in `security` |
|---|---|---|
| `issuer` | Accepted `iss` claims of the tokens, separated with commas | `authorization.issuer` |
| `discovery_url` | The provider's discovery document. Without it, `<first issuer>/.well-known/openid-configuration` | `authorization.discoveryUrl` |
| `jwks_uri` | The provider's public keys. Without it, from the discovery document | `authorization.jwksUrl` |
| `token_endpoint` | Where the component gets its own tokens. Without it, from the discovery document | `componentClient.tokenUrl` |
| `audience` | The value that the `aud` claim must contain | `authorization.audience` |
| `roles_claim` | The claim that holds the roles: a name, or a path with dots. Without it, `roles` | `authorization.rolesClaim` |
| `scope` | The scope that the component asks for in its own tokens, if the provider needs one | `componentClient.scope` |

Only `issuer` is required. The overrides are empty by default. Charts that do not check tokens (Party Management and Service Order Management) have only those under `componentClient`.

If your Canvas's identity operator does not write this ConfigMap yet, set the overrides yourself, or name a ConfigMap of your own in `authorization.configMapName`. Set all that the provider needs, and `roles_claim` in particular, because the component has no defaults for a product.

A provider can also need a scope for each API that the component calls. That one comes from the Canvas's info service, as a `scope` next to the `url` of the called API, or from `componentClient.scopes`, by the name of the dependent API. No Canvas operator writes it yet.

The called component must accept the issuer of the caller's tokens. Some providers name the address where the caller signed in, so they have one issuer outside the cluster and another inside it. List them all in `issuer`.

## Entra ID

For Entra ID, these are the values:

| Key | Value |
|---|---|
| `issuer` | `https://login.microsoftonline.com/<tenant id>/v2.0` |
| `audience` | The application id of the component's app registration |
| `roles_claim` | `roles` |
| `scope` | `api://<application id of the component>/.default` |
| scope of a called API | `api://<application id of the called component>/.default` |

They follow Entra ID's documentation and were tested with a stand-in that issues tokens like it, not with Entra ID itself. In the app registration, set `requestedAccessTokenVersion` to 2, or the tokens have another issuer.

The Canvas's identity operator creates the client and the roles in Keycloak only. For another provider, create them yourself, with the Secret that `componentClient.secretName` names.
