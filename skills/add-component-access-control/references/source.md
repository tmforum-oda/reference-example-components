# The APIs

`apply_access.py` edits a service that `create-oda-component` wrote. Run it once per API.

## `utils/ownership.js`

```js
const OWNERSHIP = {
  ServiceCatalog: {
    root: true,                                   // names its owner in relatedParty, and must
    references: { category: 'ServiceCategory' }
  },
  ServiceCategory: {
    parents: [
      { type: 'ServiceCatalog', listedIn: 'category' },     // the catalog lists it
      { type: 'ServiceCategory', refersTo: 'parentId' }     // it names its parent
    ],
    references: { parentId: 'ServiceCategory' }
  },
  ServiceSpecification: {
    owner: true,                                  // can name its owner, and follows its parents too
    parents: [{ type: 'ServiceCandidate', listedIn: 'serviceSpecification' }],
    references: { serviceSpecRelationship: 'ServiceSpecification' }
  }
};
```

- The names are class names in `api/swagger.yaml`, which are also the MongoDB collections and the
  `function` of a permission.
- `references` needs every attribute that points to a resource listed here, also the ones that give no
  ownership. A missing one lets a caller learn the id and name of another organization's resource.
- An attribute can hold an id, a reference with an `id`, or a list of either. For a reference inside each item
  of a list, write both names: `'productRelationship.product': 'Product'`. The whole item is then left out
  when its reference is hidden. Deeper nesting is not supported. If it matters, extend `organizationScope.js`
  and test it.
- Two APIs that share a database need the same `ownership.js`, with the resources of both. The access
  test compares the copies.
- The service refuses to start if a rule contradicts itself.

How the rules behave:

- A resource belongs to every organization that owns something containing it. All of them can read it.
  A caller needs all of them to change it.
- A resource that is created before anything contains it belongs to the creator's organization. That
  is kept in `_organization`, which no answer contains.
- A resource that belongs to nobody is visible only to roles for `*`. So is data from a downstream API.
- A PATCH of a list of references keeps the ones the caller was not shown.
- Work out the owner from the data, and not from a list of ids in the permission. New content then
  follows without a change to the roles.

## What the script changes

| File | Change |
|---|---|
| `utils/{accessToken,authorization,rolePermissions,organizationScope,writeResource}.js` | Added |
| `utils/{listResource,retrieveResource,notificationUtils,entrypoint,errorUtils,mongoUtils}.js` | Replaced |
| `utils/swaggerUtils.js` | `getResourceId` added, if missing |
| `service/*Service.js` | create, patch and delete call `writeResource.js`. A list or retrieve that queries the database itself calls `listResource.js` or `retrieveResource.js` |
| `index.js` | `/healthz`, `authorization.middleware` before the validation, `authorization.entrypoint` |
| `package.json` | `jose` 4, which works with `require` |

The order in `index.js` matters. The middleware runs after `swaggerMetadata`, which it needs to know the
operation, and before `swaggerValidator`, so that a caller without access learns nothing.

Every way to read or write the data must pass through these files. The script
reports every service file that still has `.collection(`. A `/listener` operation is one to look for: it needs
no token, so it must not store the event or publish it.

`listResource.js` and `retrieveResource.js` also ask downstream APIs. If the component's own versions did not,
take that part out again (`source/ProductInventory` is an example), or an upgrade adds calls that nobody asked for.

## Services the script refuses

**`*Storage.js` in `utils/`: the service stores another API version's format** (from
`implement-dual-version-api`). Merge by hand, in the v4 and the v5 service:

- Copy `accessToken`, `rolePermissions`, `organizationScope` and `authorization`, with one `ownership.js`
  that describes the **stored** format, because the rules read the database.
- In `listResource.js`: call `authorization.visibleTo` after connecting, pass the translated criteria
  through `limitCriteria` for both the count and the query, and call `redact` on the stored documents
  before they are translated.
- In `retrieveResource.js`: the same, and answer 404 instead of asking a downstream API when
  `authorization.isLimited(req)`.
- In create and patch: call `checkPayload` on the payload in the stored format, and `checkStored` before
  a patch or delete. `writeResource.js` shows the order.
- `_organization` and `_access` must survive the translation and the migration, and never reach a client.
  Drop attributes that start with `_` from what a client sends, or a client can name its own organization.
- TMF v5 names a party inside `partyOrPartyRole`. `organizationScope.js` reads the owner from there and from
  the related party itself, so one `ownership.js` serves both formats.
- A version may lose attributes when it translates. Compare the stored document before and after a change by a
  limited caller, so that what the version cannot show is neither lost nor refused. `utils/limitedChange.js` in
  `source/ProductCatalog/productCatalogV4Microservice/implementation` does this.
- `source/ProductCatalog` is a finished example of both services.
- Send events of both versions through `authorization.recipients`.

Both versions need the checks before `enforce` means anything. Run the access test on both.

**A PUT operation.** A PUT replaces the document, so it could drop the owner and the hidden references.
Write it with `checkStored` and `checkPayload`, keep `_organization`, and test it.

**A hub that does not call `notificationUtils.register`.** A listener is stored with the roles of whoever
registered it, and hears only what those may read. Make the hub's create and delete call
`notificationUtils.register(req, res, next)` and `notificationUtils.unregister(req, res, next)`, as the
other components do.

**A place for an edit that is missing.** Make that edit by hand as the table says, and run the script again.

## The MCP server

It has no access checks. It must pass on the `Authorization` header of its own caller to the API, and never
use an account of its own, which would give every caller that account's data. See
`source/ServiceCatalogManagement/MCPServerMicroservice`.

## The TMF672 API

Its source is `source/ProductCatalog/permissionSpecificationSetMicroservice`, which every component uses.
It has its own checks. Use `permissionspecapi` 1.0.5 or later: it keeps changes to the
administrator role, lets people read the sets of their own roles, and has a `/healthz` for the startup probe.

The other APIs read the caller's permission sets from it with the caller's own token, so nothing needs a
port without a token. An event has no such token: whoever registered the listener is not there when
somebody else changes a resource. For events only, `componentClient.js` signs in with the client that
the Canvas creates for the component at the identity provider, and the TMF672 API lets that client read every set.

Calls to other components use the same client. Services made by an older `create-oda-component` call them
without a token: copy `downstreamAPI.js` from its `templates/source/utils/`. `identityProvider.js` reads the Canvas's
ConfigMap for both uses. No other file may know where a token comes from.
