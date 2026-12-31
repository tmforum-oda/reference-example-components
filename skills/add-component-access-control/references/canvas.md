# The identity provider and the Canvas

`docs/identity-provider.md` lists the settings that the Canvas's identity operator writes to the ConfigMap
`<release name>-<component name>-identity`. What is said of Keycloak here was seen on a local ODA Canvas
with Keycloak 20.0.5. Check it again on another version.

## A token gets a 503

The component does not know the provider yet: the ConfigMap is missing or has no `issuer`, or the keys
cannot be read. Look at `kubectl get configmap <release name>-<component name>-identity -o yaml`. The
APIs read it again every 10 seconds, and Kubernetes can take a minute to pass on a change.

## A token is refused with 401

The answer's `message`, and the API's log line `refused with 401`, say why.

- **Wrong issuer.** The token's `iss` must be one of the values of `issuer`. Keycloak writes the address
  that the token was fetched from, so the same realm gives a different issuer through `localhost` and
  through the cluster's service name. `jwks_uri` can be the address inside the cluster.
- **Missing audience.** `aud` must contain the value of `audience`. Keycloak adds the component's client
  when a user signs in through *another* client and has a role on the component. A token of the
  component's own client lacks it. So does the token of a user who has no role on the component, which is
  why that user gets a 401 and not a 403.
- **Keycloak's `admin-cli`.** Its tokens have no roles. Use a client of your own.
- **An ID token.** Only access tokens are accepted.
- **Not a JWT.** Some providers issue opaque access tokens. The APIs cannot check those.
- **Expired.** The Canvas gives access tokens for 5 minutes. A script must renew them.

## A token is accepted, and refused with 403

- `roles_claim` names another claim than the one that holds the roles. The default is `roles`.
- The permission has no `organizationId`, or another name for it.
- The role's name in the token is not the set's `involvementRole`. The Canvas creates the role
  from the set's `name`, so keep `name` and `involvementRole` the same.
- `@baseType` must be exactly `PermissionSpecificationSet`, or the Canvas creates no role.
- A change to a permission set takes up to 10 seconds. A changed role needs a new token.

## Installing and upgrading

- **`componentRole` on an upgrade.** The component operator does not pass on roles that are added to a
  component that is already `Complete`. Create `permissionsAdministrator` on the component's client yourself.
- **From `enforce` back to `off`.** The role Job runs again and adds a second set for the Canvas role.
  Delete the existing one first, while you still can with the administrator role.
- **`helm upgrade --reuse-values`** keeps the old image tags. Save `helm get values <release>` and pass it with `-f`.
- **Order.** Upgrade the component before a user interface that depends on its entry point.
- **Conformance kits** need `mode=off`. A whole-component kit can ask for TMF669, which needs
  `permissionspec.enabled=false`, and that works only with `off`.

## A user interface

The entry point, at the root of each API, lists only the operations that the token allows. Decide what to
show from it, and not from the permission sets: the rules then live in one place. The API still checks every request.
