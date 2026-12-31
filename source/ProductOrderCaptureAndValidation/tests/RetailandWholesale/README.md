# Retail and Wholesale Test Data — Product Order Capture and Validation

This folder contains Postman collections for loading and cleaning up sample test data in a **Product Ordering Management v4** (`po1`) component instance.

The test data has four orders of Vodafone's RedBrand customers, two wholesale orders of Example MVNO Ltd, and a RedBrand `PermissionSpecificationSet`.

## Collections

| File | Purpose |
|------|---------|
| `RetailandWholesale.postman_collection.json` | Creates 6 product orders and the RedBrand PermissionSpecificationSet |
| `RetailandWholesale_Cleanup.postman_collection.json` | Deletes **every** product order of Vodafone and Example MVNO Ltd, and the RedBrand PermissionSpecificationSet |

## Data Created

### Product Orders

| Order | Products | The customer's choices |
|-------|---------|---------|
| Unlimited Max SIM Only 24-month | Unlimited Max SIM Only 24-month (×1) | eSIM, keeps their phone number, roaming on |
| Fibre 900 Pro and Unlimited Lite | Fibre 900 Pro Broadband (×1) | Installation address and date, static IP address, two Wi-Fi extenders |
| | Unlimited Lite SIM Only 12-month (×1) | Physical SIM, new number |
| Pay As You Go Starter | Pay As You Go Starter (×3) | Physical SIMs, new numbers, automatic top-up of £10 |
| Home Broadband + Mobile Bundle | Home Broadband + Mobile Bundle (×1) | Both parts start together, mobile backup on |
| | Fibre 100 Broadband (×1) | Installation address and date |
| | Unlimited Lite SIM Only 12-month (×1) | eSIM, keeps their phone number |
| MVNO Data and Voice Access | MVNO Data Access - Standard (×1) | 5 TB pooled data on 4G and 5G, charged above that |
| | MVNO Voice Access - National (×1) | Voice over LTE and Wi-Fi calling, 1000 calls at a time |
| MVNO IoT Connectivity Pack | MVNO IoT Connectivity Pack (×500) | LTE-M, 10 MB each, eSIM with several networks |

The choices are in the `product.productCharacteristic` of each order item. Their names and values come from the [product specifications](../../../ProductCatalog/tests/RetailandWholesale/README.md#product-specifications), including the values that the offering fixes, such as the speed. The component does not check them against the specification. `itemTerm` is the contract length.

The bundle is one order item, and each of its parts is another. The item of the bundle refers to its parts in `productOrderItemRelationship`, with the type `bundles`. The parts are not nested inside it, because the component creates products only for the items at the top level of an order.

Each order names its customer, as a `relatedParty` with the role `Customer`:

| Order | Customer | ID |
|---|---|---|
| Unlimited Max SIM Only 24-month | Priya Shah | `CUST-1001` |
| Fibre 900 Pro and Unlimited Lite | Harbour Street Dental Ltd | `CUST-1002` |
| Pay As You Go Starter | Tom Okafor | `CUST-1003` |
| Home Broadband + Mobile Bundle | Elena Marsh | `CUST-1004` |
| The two MVNO orders | Example MVNO Ltd | `example-mvno` |

The owner of an order is the organization of the user who places it: `vodafone` for the RedBrand orders, and `example-mvno` for the two MVNO orders. The component [sets it](../../README.md#role-based-access). The requests name the same owner, for a component that does not check tokens. The component creates a product with the same customer, owner and characteristics in the Product Inventory for each order item.

### Permission Specification Sets

#### RedBrand PermissionSpecificationSet
Gives the role `RedBrand` `ReadWrite` access, which includes reading, to what one organization owns:

| Function | Organization (`organizationId`) |
|---|---|
| `ProductOrder` | `vodafone` |
| `CancelProductOrder` | `vodafone` |

The rules are under [role-based access](../../README.md#role-based-access). The set has an effect only when the component checks tokens, and for users who have the role `RedBrand` on this component's Keycloak client. The Product Catalog has its own client, with its own `RedBrand` role.

## Prerequisites

- A running `po1` ProductOrderCaptureAndValidation component instance (see `charts/ProductOrderCaptureAndValidation`)
- The [retail and wholesale data](../../../ProductCatalog/tests/RetailandWholesale/README.md) loaded in the Product Catalog that the component is connected to, in the version that has product characteristics
- [Newman](https://github.com/postmanlabs/newman) CLI, version 6 or later, or [Postman](https://www.postman.com/) desktop app

## Configuration

Both collections use `baseUrl` and `permBaseUrl`, and the one that loads the data also uses `pc1BaseUrl`:

| Variable | Description | Default |
|----------|-------------|---------|
| `baseUrl` | Product Ordering Management v4 base URL | `https://localhost/po1-productordercaptureandvalidation/tmf-api/productOrderingManagement/v4` |
| `permBaseUrl` | Roles and Permissions Management v5 base URL | `https://localhost/po1-productordercaptureandvalidation/rolesAndPermissionsManagement/v5` |
| `pc1BaseUrl` | Product Catalog Management v4 base URL (used to look up product offering IDs) | `https://localhost/pc1-productcatalogmanagement/tmf-api/productCatalogManagement/v4` |

Verify the exposed API URLs with:
```bash
kubectl get exposedapi -n components | grep po1
```

### When the components check tokens

With `security.authorization.mode=enforce`, every request needs a token. Folder **0. Get a token** of both collections gets three from Keycloak, and the other requests send them to this component and to the Product Catalog. Without an `administratorPassword` the folder is skipped, so components that do not check tokens need no environment.

Import and select the environment of the Product Catalog's collections, [`LocalCanvas.postman_environment.json`](../../../ProductCatalog/tests/RetailandWholesale/LocalCanvas.postman_environment.json), and fill in the four passwords. [Its README](../../../ProductCatalog/tests/RetailandWholesale/README.md#when-the-component-checks-tokens) describes the variables. The users need these roles:

| User | On the Keycloak client of | Roles |
|---|---|---|
| `administratorUser` | Product Order Capture | `permissionsAdministrator` |
| | Product Catalog, to load the data | One whose permission set has at least `Read` on `ProductOffering` for all organizations |
| `salesAgentUser` | Product Order Capture | One whose permission set has `ReadWrite` on `ProductOrder` for `vodafone`, and for no other organization |
| | Product Catalog | One whose permission set has at least `Read` on `ProductOffering` for `vodafone` |
| `mvnoBuyerUser` | Both | The same for `example-mvno` |

The administrator places no orders, because an order belongs to the organization of the user who places it.

The component looks up the offerings of an order in the catalog with the token of the user who places it. Without a role there that can read them, creating an order answers 422, or 403 if the token is not meant for the catalog.

## Running with Postman

1. Import the collection file into Postman
2. Update the collection variables if needed
3. If the components check tokens, select the environment with the passwords
4. Open the **Collection Runner** and run all requests in order

## Running with Newman

### Install Newman

```bash
npm install -g newman
```

### Load test data

```bash
newman run RetailandWholesale.postman_collection.json --env-var baseUrl=https://localhost/po1-productordercaptureandvalidation/tmf-api/productOrderingManagement/v4 --env-var permBaseUrl=https://localhost/po1-productordercaptureandvalidation/rolesAndPermissionsManagement/v5 --env-var pc1BaseUrl=https://localhost/pc1-productcatalogmanagement/tmf-api/productCatalogManagement/v4 --insecure
```

### Clean up

> **Warning:** This deletes every product order of Vodafone and Example MVNO Ltd, including those that this folder did not create. Of the permission specification sets, it deletes only `RedBrand`, because the others give users their access. The products that the orders created stay in the Product Inventory.

```bash
newman run RetailandWholesale_Cleanup.postman_collection.json --env-var baseUrl=https://localhost/po1-productordercaptureandvalidation/tmf-api/productOrderingManagement/v4 --env-var permBaseUrl=https://localhost/po1-productordercaptureandvalidation/rolesAndPermissionsManagement/v5 --insecure
```

### With a token

Add these options to either command:

```bash
-e ../../../ProductCatalog/tests/RetailandWholesale/LocalCanvas.postman_environment.json --env-var keycloakAdminPassword=... --env-var administratorPassword=... --env-var salesAgentPassword=... --env-var mvnoBuyerPassword=...
```

> **Note:** `--insecure` disables SSL certificate verification for self-signed localhost certificates.
