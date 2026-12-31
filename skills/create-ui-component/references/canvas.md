# On a Canvas, and without one

## Choices that cannot work

The Canvas connects a dependent API to an exposed API with **the same specification address** (`specification[].url`).
The Component resource cannot say which component it means. So:

- Two APIs with the same address cannot be in one interface. This happens with TMF672 and TMF669, which most
  components expose with one address. `generate.py` refuses it. Keep the one that the user needs most, or
  make a second interface.
- An address that differs from the one in the component's chart is never found, even if the version is the same.
- Two installations of a component on a Canvas are told apart by the role that is granted (below).

The Canvas checks addresses at `/<component name>/...`. APIs of one component must come from one installation of
it. The server refuses to use a component whose APIs come from different ones.

## Connecting it

With the Keycloak dependency operator, the interface's own client (`<release>-<component>`) has a service account.
Give it a role on the client of **each** component. Any role will do, because the interface never uses that account
to call an API, so choose one that grants nothing. Until every API is resolved, the component shows
`In-Progress-DepApi`. The interface already works with the components that are connected.

People need the role from `security.userRole` on the interface's client.

## Who can do what

The server adds the token of the person who is signed in to every call. **Each chosen component receives it**, so
do not combine components that should not see each other's users.

- A component with the checks of `add-component-access-control` lists only the allowed operations in its entry point.
  The interface hides the rest.
- A component without them allows everything, to everyone who can reach its API. The role to open the interface
  is then the only limit, and it only limits this interface. Tell the user.

## Running it without a Canvas

Each API service needs Node.js and a MongoDB (`docker run -d -p 27017:27017 mongo:5.0.1`). Work in a copy of the
service, because it changes files in its `node_modules` when it starts:

```bash
cp -r source/<C>/<x>Microservice/implementation /tmp/<x> && cd /tmp/<x> && npm install
PORT=8081 COMPONENT_NAME=r1-<component> MONGODB_HOST=127.0.0.1 MONGODB_PORT=27017 MONGODB_DATABASE=<component> \
  OTL_EXPORTER_TRACE_PROTO_ENABLED=false NODE_ENV=production node index.js
```

Use one port and one database for each component. The README in the generated source has an `UPSTREAMS` value for
components on ports 8081 and up. Then `npm start`.

Sign-in works with any OpenID Connect provider. To try it, run `keycloak/keycloak:20.0.5` with `start-dev`, create a realm, a public client with the redirect
address `http://localhost:8080/auth/callback`, and a user. Then set `OIDC_ISSUER=http://<keycloak>/realms/<realm>`
and `PUBLIC_URL=http://localhost:8080`. To try the role too, set `REQUIRED_ROLE`,
`COMPONENT_NAME` and `ROLES_CLAIM=resource_access.<client>.roles`, which is where Keycloak has the roles of a client. Generate passwords, and never commit or print one.

## Things that look like errors of the interface

| What you see | Why |
|---|---|
| "The form could not be loaded", or a form with too few fields | The service publishes its description elsewhere. Check `docs` |
| Every change is refused with 400 | Compare the request in the browser's network panel with the API description. v5 APIs require `@type` on every object, which the interface adds |
| A field is a set of text boxes instead of a menu | Nothing in the interface has the definition that it refers to |
| A 500 on every PATCH or DELETE | Often a defect in the component's service. Repeat the call with `curl` |
| Signing in returns to the sign-in page | Old cookies from another interface, or an issuer that differs from the address that the browser uses |
