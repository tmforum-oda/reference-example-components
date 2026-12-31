# Vodafone and Partner Test Data — Service Inventory

Services that customers of Vodafone and of Example Partner Ltd have, for a **Service Inventory** component. They use the specifications in the [Service Catalog test data](../../../ServiceCatalogManagement/tests/VodafoneAndPartner/README.md).

| File | Purpose |
|------|---------|
| `VodafoneAndPartner.postman_collection.json` | Creates the services |
| `VodafoneAndPartner_Cleanup.postman_collection.json` | Deletes them, matched by name and customer, and leaves everything else |

## Data created

| Owner | Service | Customer | State |
|---|---|---|---|
| Vodafone | Vodafone Mobile Voice | Example Customer 1001 | `active` |
| Vodafone | Vodafone 5G Mobile Data | Example Customer 1001 | `active` |
| Vodafone | Vodafone eSIM Profile | Example Customer 1001 | `active` |
| Vodafone | Vodafone Fibre Access | Example Customer 1002 | `active` |
| Vodafone | Vodafone Managed Home Wi-Fi | Example Customer 1002 | `active` |
| Vodafone | Vodafone IoT SIM Connectivity | Example MVNO Ltd | `inactive` |
| Vodafone | Vodafone Fibre Access | Example Customer 1003 | `reserved` |
| Example Partner Ltd | Partner Cloud Backup | Example Customer 2001 | `active` |
| Example Partner Ltd | Partner Endpoint Protection | Example Customer 2001 | `active` |
| Example Partner Ltd | Partner Video Streaming | Example Customer 2002 | `inactive` |
| Example Partner Ltd | Partner Screen Repair | Example Customer 2003 | `reserved` |

The owner is the `relatedParty` with the role `Owner`, and decides who sees the service when the component checks access. The customer is another `relatedParty`, and gets no access from that. The characteristics have the names and values that the specifications allow. No service refers to a product or an order.

## Running with Newman

Newman 6 or later. Loading twice creates a second copy, so clean up first.

```bash
newman run VodafoneAndPartner.postman_collection.json --insecure
newman run VodafoneAndPartner_Cleanup.postman_collection.json --insecure
```

| Variable | Description | Default |
|---|---|---|
| `baseUrl` | Service Inventory Management v4 base URL | `https://localhost/si1-serviceinventory/tmf-api/serviceInventory/v4` |
| `sc1BaseUrl` | Service Catalog Management v4 base URL, to look up the specifications | `https://localhost/sc1-servicecatalogmanagement/tmf-api/serviceCatalogManagement/v4` |

`--insecure` is only needed for a self-signed certificate, such as on `localhost`. In Postman, run every request in order with the Collection Runner.

If the Service Catalog data is loaded again, its ids change. Clean up and load this data again afterwards.

### When the components check tokens

Add the environment and the two passwords to either command:

```bash
-e ../../../ProductCatalog/tests/RetailandWholesale/LocalCanvas.postman_environment.json --env-var keycloakAdminPassword=... --env-var administratorPassword=...
```

The user, `catalog-administrator` by default, needs a role with `ReadWrite` on `Service` for all organizations (`*`) in the Service Inventory, and one with at least `Read` on `ServiceSpecification` in the Service Catalog. The [Product Catalog's README](../../../ProductCatalog/tests/RetailandWholesale/README.md#when-the-component-checks-tokens) describes the other variables.
