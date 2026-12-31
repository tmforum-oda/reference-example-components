# Access Control Test Data

Permission sets, users and catalog data that show whether [role-based access](../../README.md#role-based-access) works in a running component, for the catalog (TMF633), the service levels (TMF657) and the roles (TMF672).

| File | Purpose |
|------|---------|
| `access-test-data.json` | The permission sets, the users with what each should see, and the catalog data |
| `access-test.mjs` | Loads the data, signs in as each user to check what it can see and change, and removes the data |

Every permission set, role and user starts with `access-test-`, and every catalog resource and service level with `Access Test`. The data uses the same two organizations as the [Vodafone and partner sample data](../VodafoneAndPartner/README.md) and can be loaded next to it. The check looks only at its own data.

## Users

| User | Role allows | Catalogs it sees |
|---|---|---|
| `access-test-vodafone-viewer` | Read, `vodafone` | Vodafone |
| `access-test-vodafone-editor` | ReadWrite, `vodafone` | Vodafone |
| `access-test-partner-viewer` | Read, `example-partner` | Partner |
| `access-test-partner-editor` | ReadWrite, `example-partner` | Partner |
| `access-test-both-viewer` | both viewer roles | Vodafone and partner |
| `access-test-mixed` | Vodafone editor and partner viewer | Vodafone and partner, but changes only Vodafone |
| `access-test-catalog-admin` | ReadWrite, `*` | Everything |
| `access-test-specification-viewer` | Read on specifications only, `vodafone` | Refused, but it can list Vodafone's specifications |
| `access-test-no-limit` | Read, with no `organizationId` | Refused (403) |
| `access-test-no-role` | nothing | Refused (401, because Keycloak then leaves the component out of the token's audience) |
| `access-test-roles-viewer` | Read on `PermissionSpecificationSet` | Refused, but it reads all roles |
| `access-test-roles-editor` | ReadWrite on `PermissionSpecificationSet` | Refused, but it reads all roles. It cannot change them |
| `access-test-roles-admin` | the chart's `administratorRole` | Refused, but it reads and changes all roles |

Each role has the same access to service levels as to catalogs, except `access-test-specification-viewer`, which gets a 403 for them.

Every user with a role can also read the permission sets of their own roles, and gets a 404 for any other.

## Catalog data

| Data | Tests |
|---|---|
| Vodafone Catalog and Partner Catalog, with categories, candidates and specifications | Each role sees only its own organization |
| Shared Specification, offered in both catalogs | Both can read it, and neither editor can change it |
| Vodafone Specification, which depends on Partner Specification | The reference is left out for roles that cannot see its target |
| Partner Draft Specification, in no catalog but with its own owner | Belongs to the partner |
| Unowned Catalog and its content | Only a role for every organization sees it |
| Orphan Specification, in no catalog and without an owner | Only a role for every organization sees it |
| Vodafone, Partner and Shared Service Level, each with an objective and used by the specification of the same name | Service levels follow the specifications. Neither editor can change the shared one |
| Orphan Service Level and its objective, used by no specification | Only a role for every organization sees them |

## Running it

Use a test realm. `load` adds users who sign in with a password, and a public client that allows it. It needs Node.js 18 or later, a Keycloak administrator, and a component with `security.authorization.mode=enforce`.

```bash
export COMPONENT_NAME=r1-servicecatalogmanagement
export BASE_URL=https://localhost
export KEYCLOAK_URL=http://localhost:8083
export KEYCLOAK_ADMIN_PASSWORD=...
export TEST_USER_PASSWORD=...      # any password; the test users get it

node access-test.mjs load
node access-test.mjs check
node access-test.mjs cleanup
```

`check` takes about half a minute, prints every difference, and ends with exit code 1 if there is one. It changes a role to see that the change applies to tokens that were already issued, and changes it back.

| Setting | Default | Meaning |
|---|---|---|
| `KEYCLOAK_REALM` | `odari` | The realm that the component trusts |
| `KEYCLOAK_ADMIN` | `admin` | An administrator in the `master` realm |
| `AUTHORIZATION_CLIENT_ID` | `COMPONENT_NAME` | The Keycloak client of the component, if it has another name |
| `ADMINISTRATOR_ROLE` | `permissionsAdministrator` | The chart's `administratorRole` |
| `CATALOG_URL`, `QUALITY_URL`, `ROLES_URL` | from `BASE_URL` | The addresses of the TMF633, TMF657 and TMF672 APIs, if they are not behind one gateway |

- The issuer of the tokens is the address in `KEYCLOAK_URL`, so that address must be in the chart's `issuer`.
- On an ODA Canvas whose Keycloak has the base path `/auth`, include it: `KEYCLOAK_URL=http://localhost:8083/auth`.
- For a self-signed certificate, such as on `localhost`, also set `NODE_TLS_REJECT_UNAUTHORIZED=0`. Use it only for a local test.
