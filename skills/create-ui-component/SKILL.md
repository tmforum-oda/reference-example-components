---
name: create-ui-component
description: >
  Create a user interface for one or more ODA Components, on top of one or more of their TM Forum
  Open APIs. It generates a solution component based on the Service Catalog UI: a web interface with
  lists, forms, a map of how the resources connect, help and OpenID Connect sign-in, plus its Helm chart
  with the dependent APIs. Use it whenever the user wants to:
  - Create a UI, web interface, portal, admin console or front end for a component or a TMF API
  - Put one interface on top of several components, such as an Inventory UI for Product and Service Inventory
  - View and edit the data of a reference component in a browser
  - Add a component or an API to an interface that this skill generated
  Not for building the component that has the APIs (create-oda-component), or for its access checks
  (add-component-access-control).
---

# Create a user interface component

The user chooses components and their APIs. The result is one interface for all of them, in
`source/<Name>UI` and `charts/<Name>UI`, as a **solution component**: an ODA Component with a `SOL-` id
that has no APIs of its own, and declares the chosen ones as dependent APIs.

`source/ServiceCatalogUI` is the example that the templates come from. What differs between interfaces
is in one file, `ui.config.json`. Forms come from the API descriptions, so there is no code to write per
resource.

## Files

- `scripts/components.py`: lists the components that can be chosen, with their APIs and resources
- `scripts/draft_config.py`: drafts `ui.config.json` for a choice
- `scripts/generate.py`: checks that file, and writes the source, the chart and the entries in the repository's lists
- `references/config.md`: every field of `ui.config.json`. Read it before you edit the draft
- `references/canvas.md`: which choices cannot work on a Canvas, access checks, and running it. Read it before you agree the choice
- `templates/`: what the scripts copy

In the commands, `S` is `skills/create-ui-component`. Run them from the repository root. They need
Python with PyYAML, and the result needs Node.js 22.

## Steps

### 1. Agree the components and APIs

```bash
python S/scripts/components.py
```

If the user has not named them, show a short table of the components and their APIs, and ask which to use.
If they named components only, propose the core API of each. If they named something that several
components have, ask which one. Leave out APIs that they did not ask for, but mention one that would add
an obvious link, once.

Then confirm the choice in one table, with a name such as `InventoryUI`:

| Component | API | Resources | What people can do |
|---|---|---|---|

Say these things if they apply:
- **A component that checks no tokens** (`components.py` says so): everyone who may open the interface can
  change everything in it. `add-component-access-control` is the way to change that.
- **An API that is only there with a chart option**, such as `TMF620:v5`: the component has to be installed with it.
- **Two APIs with the same specification address**: they cannot be in one interface. See `references/canvas.md`.

If the user already named the components and the APIs, there is nothing to ask. State the choice and go on.

### 2. Draft the configuration

```bash
python S/scripts/draft_config.py --name InventoryUI --title Inventory \
  --use ProductInventory=TMF637 --use ServiceInventory=TMF638 --out <scratch folder>/ui.config.json
```

Write it outside the repository. The script also prints which resources refer to each other. A component
outside this repository can be given as the path of its Component file, and an API without a description
here with `--describe`.

### 3. Improve it

The draft has the words of the API descriptions, which are written for developers. Edit the file, with
`references/config.md`:

- Replace each text that starts with `TODO`. `generate.py` refuses to run while there is one.
- Rewrite each `about` in a sentence that a user of the interface understands.
- Choose the columns that identify a resource in a list: its name, status, and what it belongs to.
- Correct names that the script guessed, such as a plural, or a label like "Realizing service" for a list.
- Order the `map` from what contains to what is contained. Remove it if the resources are not connected.

Only claim what the API description says. Do not invent attributes or rules.

### 4. Generate

```bash
python S/scripts/generate.py --config <scratch folder>/ui.config.json
```

It stops with a list of reasons if something cannot work. After this, `ui.config.json` in the generated
source is the one to edit. For an interface that exists, change that file, and use `--force` only if you
want the generated files written again: it replaces changes that were made to them by hand.

### 5. Test and run

```bash
cd source/<Name>UI/<name>UIMicroservice/implementation && npm ci && npm test && npm run build
helm lint charts/<Name>UI
```

Render the chart three ways: as it is, with `--api-versions oda.tmforum.org/v1alpha1/ExposedUI`, and with
`component.enabled=false,gateway.enabled=false`.

Then **run it against the real components**, because tests cannot show that a component accepts what a
form sends. `references/canvas.md` says how to do that without a Canvas. In a browser:
1. create one resource of each type, with a reference to another if it can have one
2. follow that reference, edit the resource, and delete it
3. open the map and the help page

If a component refuses a request, find out which side is wrong before you change the interface.
A defect in the component is the user's decision: report it.

### 6. Install it, if the user asks

Ask before you change a running Canvas or publish an image. The chart's README has the commands. After the
installation, someone has to connect each component and give people the role to open the interface. Offer to
do both.

## Tell the user at the end

- the components, APIs and resources that the interface covers, and anything that was left out
- what you tested, and what you could not
- which components check no tokens, so who can change their data
- that the image has to be published before the chart can be installed elsewhere, and that the build
  workflow does this from `dockerbuild-config.yaml`
- what to do on the Canvas to connect it: a role on **each** component's client at the identity provider
