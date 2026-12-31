---
name: add-component-access-control
description: >
  Add role-based access control to an existing ODA Component, so that each caller sees and changes
  only the data of the organizations that their role covers. It checks OpenID Connect tokens in the
  component's APIs, reads what each role may do from TMF672 permission sets, and adds
  off / log / enforce modes to the Helm chart. Use it whenever the user wants to:
  - Add authentication, authorization, access control, multi-tenancy or role-based access to a component or a TMF API
  - Validate the inbound token, or return only the data for the role or organization in it
  - Make one catalog, party, order or inventory visible to one organization and not to another
  - Create the roles, permission sets or sample accounts for a component that has these checks
  Not for building the component (create-oda-component) or for the Canvas's own identity operator.
---

# Add access control to an ODA Component

The component starts with APIs that answer anyone. It ends with APIs that check an access token
from any OpenID Connect provider,
look up the caller's roles in the component's own TMF672 permission sets, and show or change only
what belongs to the organizations those roles cover.

`source/ServiceCatalogManagement` and `charts/ServiceCatalogManagement` are the worked example. This
skill needs the component to have the TMF672 API (`permissionspec.enabled=true`).

## How it works

1. **Token.** Signature, issuer, expiry and audience are checked. The Canvas writes
   the provider's settings, and the claim that holds the roles, to a ConfigMap that the APIs read. The
   component has no logic for one product. Keep it that way (`docs/identity-provider.md`).
2. **Permissions.** Each role is a TMF672 `PermissionSpecificationSet`. A permission has a `function`
   (the resource's class name), an `action` (`Read` or `ReadWrite`) and a characteristic
   `organizationId`, with organization ids or `*`. Without that limit it grants nothing.
3. **Ownership.** The organization is recorded in the data, as `relatedParty` with the role `Owner`
   and the `@referredType` `Organization`. Resources that have no `relatedParty` belong to whatever
   contains them. `utils/ownership.js` holds these rules, and is the only file that differs per API.

| Case | Answer |
|---|---|
| No token, or one that is not valid for this component | 401 |
| No role that allows the operation | 403 |
| A list | Only the permitted resources, and a count of those |
| Another organization's resource | 404 |
| A change to a resource that also belongs to another organization | 403 |
| A reference to something the caller cannot see | 400 on a write, left out of an answer |
| The keys or the permission sets cannot be read | 503 |

## Files

- `references/source.md`: ownership rules, the code, services that need a merge by hand
- `references/chart.md`: the chart, turning it on, what stays unprotected
- `references/canvas.md`: identity provider and Canvas behaviour that causes refusals. Read it before you debug one
- `scripts/apply_access.py`, `scripts/apply_chart.py`: make the edits
- `templates/`: the files that the scripts copy, and `templates/tests/` for the access test

In the commands, `S` is `skills/add-component-access-control`. Run them from the repository root.

## Steps

### 1. Look, and agree the ownership rules

List the component's APIs, their resources, and which resources have `relatedParty`. The script can
write this list as a draft:

```bash
python S/scripts/apply_access.py --service source/<C>/<x>Microservice/implementation --dry-run
```

If it stops, follow `references/source.md` first. Then propose, in one table, who owns each resource:

| Resource | Belongs to |
|---|---|
| ServiceCatalog | The organization it names as `Owner` |
| ServiceCategory | The catalog that lists it |

**Wait for the user to agree to the table.** A wrong rule shows data to the wrong organization, and
the specification cannot tell you the right one. Ask in particular about:
- resources without `relatedParty` that nothing else refers to
- resources that several organizations can share. Everyone who owns a part can read them, and nobody
  but a role for all of them can change them
- APIs that store personal data, such as TMF632, where "the organization that owns the record" may
  not be the right question. This skill limits by organization, not by person

Also ask whether another API of the component shows the same data. An unchecked one undoes the checks.

### 2. Change each API

Write the agreed rules in an `ownership.js` (start from the draft, or from `templates/ownership.js`),
and apply it to **every** API that shares the database:

```bash
python S/scripts/apply_access.py --service <service folder> --ownership <ownership.js>
```

The script lists every file whose code it replaced. Look at each with `git diff`, and put back rules
that were the component's own, such as mandatory attributes that are checked in `service/*.js`. Then run
`npm install` in the service. The mode is `off` until the chart changes it.

### 3. Test the APIs

Copy `templates/tests/` to `source/<C>/tests/`, and fill in `access.test.config.json`: one entry per
API, and per resource a body that the API accepts, and `links` for its references. Then, with a MongoDB on port 27017:

```bash
cd source/<C>/tests && node --test access.test.js
```

It signs its own tokens and needs no identity provider. It covers what is the same for every API. **Write more
tests for the links between resources**, because that is where the agreed rules are: what a container
shows, content that two organizations share, references that must be hidden, and moving a resource to
another organization. `source/ServiceCatalogManagement/tests/authorization.test.js` has an example of each.

Run the component's earlier tests and its conformance kits too, with the mode `off`. The kits send no
valid token, so they cannot run with `enforce`.

### 4. Change the chart

```bash
python S/scripts/apply_chart.py --chart charts/<C> --api <name> [--api <name> ...]
```

Follow what it prints under "Check", and `references/chart.md` for the images, versions, README and
MCP server. Then render and lint the chart in all three modes. With `off`, only the startup probes
may differ from before, and the identity settings are new if the chart had none.

### 5. Prepare roles and accounts

Propose the roles, and have the user confirm who gets which. A usual set is an administrator (`*`), and
a viewer and an editor per organization. Only the chart's `administratorRole` can change permission
sets, because whoever can change them can give any role any access.

Where the repository has them, `source/EndToEndDemo/`, and `keycloak.mjs` and `AccessControl/` in
`source/ServiceCatalogManagement/tests/`, create permission sets, users and passwords, and check a
running component. Adapt their data. Never commit a password, or print one.

### 6. Turn it on, in this order

Turning it on refuses every caller without a role, so **ask the user before you change a running component**.

1. Give every root resource an owner, and create the permission sets while no token is needed.
2. Install with `mode=log`. Read the logs with the user: each `refused with` line is a caller that
   `enforce` will turn away.
3. Change to `mode=enforce`, and give the administrator role to a person.
4. Sign in as each kind of user and check what they see. Use `references/canvas.md` if a token is refused.

## Tell the user at the end

- the ownership rules you used, and any that were your choice
- what the tests covered, and what you could not run
- what stays unprotected (`references/chart.md`)
