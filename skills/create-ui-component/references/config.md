# ui.config.json

The server, the pages, the help page and the tests read it. Changing anything except the APIs and their
`dependencyName` or `specification` needs no change to the chart.

## The interface

| Field | Meaning |
|---|---|
| `name` | Folder name, in PascalCase and ending in `UI` |
| `component` | Chart, image and component name: `name` in small letters |
| `id` | `SOL-<name>`. A `TMFC` number is only for components that TM Forum specifies |
| `title` | What people see at the top of the page |
| `description` | One sentence for the chart and READMEs |
| `about` | Paragraphs at the start of the help page |
| `maintainer` | For the Component resource. The draft copies it from the first component, so check it. The functional block is not a setting: every user interface component is in `EngagementManagement` |
| `role` | Role that people need to open the interface |

## Components and APIs

`components` is a list. Each has a `key`, `code` (TMFC number, or null), `title`, `about` and:

- `accessControl`: whether the component can check tokens. The help page and READMEs say what follows from it.
- `apis`: the APIs that the interface uses.

| Field of an API | Meaning |
|---|---|
| `key` | Its path in the interface, `/api/<key>`, and the name of its file in `api-docs/` |
| `id`, `title`, `about` | For the help page |
| `segment` | `coreFunction` or `securityFunction`: where the chart declares the dependency |
| `dependencyName` | Name of the dependent API. The server finds the address by it |
| `specification` | Address of the specification. **It has to be the one in the component's own chart**, because the Canvas matches on it |
| `service`, `port`, `path` | Kubernetes Service without the release name, port, and path after the component name. For use without a Canvas |
| `docs` | Where the API publishes its description, after its base URL. Some services have `api-docs` without a slash. `null` means nowhere, and the copy in `api-docs/` is used |
| `entryPoint` | Whether the entry point lists its operations. If `false`, the interface offers everything, and the component decides |

## Resources

| Field | Meaning |
|---|---|
| `type` | Unique in the interface, and in the address of its pages. Usually the same as `path` |
| `path` | Path in the API |
| `definition` | Name of the resource in the API description, without `_FVO` or `_Create`. References are recognised by it: `ServiceRef` leads to the resource whose definition is `Service` |
| `operations` | `GET` and any of `POST`, `PATCH`, `DELETE`. Remove one to take it out of the interface. The server then refuses it too |
| `one`, `many` | "product" and "Products", for buttons and titles |
| `about`, `help` | One sentence under the title, and more paragraphs for the help page |
| `titleField` | Attribute that names a resource, if it is not `name` |
| `columns` | Attributes in the list. `customer` shows the related party with the role `Customer` |
| `attributes` | Attributes that the help page explains, with a sentence each |
| `linked` | `false` for resources that nothing refers to, such as jobs. They are then not loaded to find references |
| `byOrganization` | `false` if permissions on it have no organization limit. Only used with permission sets |

**Product orders.** If the interface has both `ProductOrder` (TMF622, with `POST`) and the `ProductOffering` and
`ProductSpecification` of a catalog (TMF620, `GET` is enough), the order form lets people choose an offering and then the
options of its specification. With `Product` (TMF637) they can also choose an existing product to change or end, and with
`ProductOfferingPrice` they see what an offering costs. Without the catalog, an order item is entered field by field.

The form asks for the customer, and stores it as a related party with the role `Customer`. It does not show the other
related parties, because the component sets the owner of an order. The page of an order shows them all.

## Presentation

| Field | Meaning |
|---|---|
| `navigation` | Groups of the menu: `title`, `types`, and `about`, the key of the API or topic that explains it |
| `map` | Types to draw side by side, from left to right. Empty means no map |
| `labels` | Names of attributes, where "productOffering" → "Product offering" is not good enough |
| `topics` | More help topics: `id`, `group`, `title`, `text` (paragraphs) |
| `attributeTopics` | `{ attribute: topic id }`: fields that get a **?** which opens that topic |

## Permission sets

An interface with a component's TMF672 API gets a form that gives roles access to the resources of **that**
component. It writes the format that `add-component-access-control` enforces. In a component without those
checks, the sets have no effect, and the form says so. Only include TMF672 if the user wants to manage roles.
