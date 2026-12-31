# reference-example-components
Reference example ODA Components Helm Chart repository


[Helm](https://helm.sh) must be installed to use the charts.  Please refer to
Helm's [documentation](https://helm.sh/docs) to get started.

Once Helm has been set up correctly, add the repo as follows:

```
helm repo add oda-components https://tmforum-oda.github.io/reference-example-components
```

If you had already added this repo earlier, run `helm repo update` to retrieve
the latest versions of the packages.  You can then run `helm search repo
oda-components` to see the charts.

To install the <chart-name> chart:

    helm install <release name> oda-components/<chart-name> -n components

To uninstall the chart:

    helm delete <release name> -n components


## Available Components

| ODA Component | Chart name | Chart | Source |
|---------------|------------|-------|--------|
| TMFC001 Product Catalog Management | `productcatalog` | [charts/ProductCatalog](charts/ProductCatalog/) | [source/ProductCatalog](source/ProductCatalog/) |
| TMFC002 Product Order Capture And Validation | `productordercaptureandvalidation` | [charts/ProductOrderCaptureAndValidation](charts/ProductOrderCaptureAndValidation/) | [source/ProductOrderCaptureAndValidation](source/ProductOrderCaptureAndValidation/) |
| TMFC005 Product Inventory | `productinventory` | [charts/ProductInventory](charts/ProductInventory/) | [source/ProductInventory](source/ProductInventory/) |
| TMFC006 Service Catalog Management | `servicecatalogmanagement` | [charts/ServiceCatalogManagement](charts/ServiceCatalogManagement/) | [source/ServiceCatalogManagement](source/ServiceCatalogManagement/) |
| TMFC007 Service Order Management | `serviceordermanagement` | [charts/ServiceOrderManagement](charts/ServiceOrderManagement/) | [source/ServiceOrderManagement](source/ServiceOrderManagement/) |
| TMFC008 Service Inventory | `serviceinventory` | [charts/ServiceInventory](charts/ServiceInventory/) | [source/ServiceInventory](source/ServiceInventory/) |
| TMFC028 Party Management | `partymanagement` | [charts/PartyManagement](charts/PartyManagement/) | [source/PartyManagement](source/PartyManagement/) |

## User interfaces

A user interface is a solution component: an ODA Component that TM Forum has no specification for. Each one is installed next to the components it works with, and declares their APIs as dependent APIs. The [`create-ui-component`](skills/create-ui-component/SKILL.md) skill creates one for the components and APIs that you choose.

| User interface | Chart name | Chart | Source |
|----------------|------------|-------|--------|
| Service Catalog UI, for TMFC006 Service Catalog Management | `servicecatalogui` | [charts/ServiceCatalogUI](charts/ServiceCatalogUI/) | [source/ServiceCatalogUI](source/ServiceCatalogUI/) |
| Inventory UI, for TMFC005 Product Inventory, TMFC008 Service Inventory | `inventoryui` | [charts/InventoryUI](charts/InventoryUI/) | [source/InventoryUI](source/InventoryUI/) |
| Product Catalog UI, for TMFC001 Product Catalog, with a read-only view of TMFC006 Service Catalog Management | `productcatalogui` | [charts/ProductCatalogUI](charts/ProductCatalogUI/) | [source/ProductCatalogUI](source/ProductCatalogUI/) |
| Product ordering UI, for TMFC002 Product Order Capture and Validation, with a read-only view of TMFC001 Product Catalog, TMFC005 Product Inventory, TMFC006 Service Catalog Management and TMFC008 Service Inventory | `productordercaptureui` | [charts/ProductOrderCaptureUI](charts/ProductOrderCaptureUI/) | [source/ProductOrderCaptureUI](source/ProductOrderCaptureUI/) |

## Optional Features

### TMF620 v4 and v5 in the Product Catalog

From chart 1.5.0 the Product Catalog component exposes TMF620 Product Catalog Management **v4 and v5 side by side**, over one MongoDB that stores every resource in the v5 format. The Canvas shows two ExposedAPIs (`...-productcatalogmanagement-v4` and `...-productcatalogmanagement-v5`), a resource created through one version can be used through the other, and existing v4 data is migrated on startup. Where v4 cannot carry v5 data, the v4 API returns an `X-TMF-Compatibility-Warning` header or a TMF error that says what to do, and the metrics API counts each case. See the [chart README](charts/ProductCatalog/README.md#tmf620-v4-and-v5) and the [compatibility matrix](specs/87-productcatalog-tmf620-v4-v5/compatibility-matrix.md).

v5 is on by default. To expose v4 only:

```
helm install <release name> oda-components/productcatalog --set component.tmf620v5.enabled=false -n components
```

### Optional API Dependency

The Product Catalog component can be installed with an option API dependency (for a downstream Product Catalog API). By default, this dependency is not enabled. You can enable it with:

```
helm install <release name> oda-components/productcatalog --set component.dependentAPIs.enabled=true -n components
```

### Optional MCP Server

The Product Catalog component includes a Model Context Protocol (MCP) server that provides AI agent capabilities. By default, this feature is not enabled. You can enable it with:

```
helm install <release name> oda-components/productcatalog --set component.MCPServer.enabled=true -n components
```

Or when upgrading:

```
helm upgrade <release name> oda-components/productcatalog --set component.MCPServer.enabled=true -n components
```

The Service Order Management component (TMFC007) also includes an optional MCP server, enabled the same way:

```
helm install <release name> oda-components/serviceordermanagement --set component.MCPServer.enabled=true -n components
```


## License

This repository is licensed under the [Apache License, Version 2.0](LICENSE), the same as [oda-canvas](https://github.com/tmforum-oda/oda-canvas). Third-party material vendored into the repository (for example `skills/skill-creator/`) keeps its own license, as stated in the `LICENSE` file in its directory.
