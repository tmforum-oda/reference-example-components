# Vodafone and Partner Test Data — Service Catalog Management

Sample data for a **Service Catalog Management** component.

| File | Purpose |
|------|---------|
| `VodafoneAndPartner.postman_collection.json` | Creates both catalogs with their categories, candidates, specifications and service levels |
| `VodafoneAndPartner_Cleanup.postman_collection.json` | Deletes that data, matched by name, and leaves everything else |

## Data created

Each service below is one `ServiceCandidate` and one `ServiceSpecification` (the same name with "Specification" added). The two catalogs share no resources. The Vodafone catalog is valid from 2026, and the partner catalog from 2026 to the end of 2028.

### Vodafone Service Catalog

Owned by `Vodafone` (`relatedParty.id` = `vodafone`).

| Category | Service | Status |
|---|---|---|
| Vodafone Mobile Services | Vodafone Mobile Voice | Active |
| Vodafone Mobile Services | Vodafone 5G Mobile Data | Active |
| Vodafone Mobile Services | Vodafone SMS Messaging | Active |
| Vodafone Mobile Services | Vodafone eSIM Profile | Active |
| Vodafone Mobile Services | Vodafone 3G Mobile Data | Retired |
| Vodafone IoT Services (under Vodafone Mobile Services) | Vodafone IoT SIM Connectivity | Active |
| Vodafone Broadband Services | Vodafone Fibre Access | Active |
| Vodafone Broadband Services | Vodafone Managed Home Wi-Fi | Active |
| Vodafone Broadband Services | Vodafone Home and Mobile Bundle (bundle) | Active |

Two more specifications, Vodafone Mobile Subscription and Vodafone Fibre Line, are in no category and have no candidate, because customers do not order them. They are the resource-facing services that the ones above run on.

### Partner Service Catalog

Owned by `Example Partner Ltd` (`relatedParty.id` = `example-partner`).

| Category | Service | Status |
|---|---|---|
| Partner Security Services | Partner Endpoint Protection | Active |
| Partner Security Services | Partner Cloud Backup | Active |
| Partner Security Services | Partner Identity Monitoring | In test |
| Partner Entertainment Services | Partner Video Streaming | Active |
| Partner Entertainment Services | Partner Music Streaming | Active |
| Partner Entertainment Services | Partner Entertainment Bundle (bundle) | Active |
| Partner Device Care Services | Partner Screen Repair | Active |

### Service levels

These are in the Service Quality Management API (TMF657). Each service level specification is used by the service specifications in the last column.

| Service level specification | Objectives | Used by |
|---|---|---|
| Vodafone Mobile Service Level | Vodafone Mobile Data Availability (at least 99.9%), Vodafone Mobile Call Setup Success (at least 99%) | Vodafone Mobile Voice, Vodafone 5G Mobile Data |
| Vodafone Fibre Service Level | Vodafone Fibre Availability (at least 99.95%), Vodafone Fibre Fault Repair Time (at most 24 hours) | Vodafone Fibre Access |
| Partner Digital Service Level | Partner Platform Availability (at least 99.5%), Partner Support Response Time (at most 4 hours) | Partner Endpoint Protection, Partner Cloud Backup, Partner Video Streaming |
| Partner Repair Service Level | Partner Support Response Time (at most 4 hours), Partner Screen Repair Turnaround (at most 48 hours) | Partner Screen Repair |

## What the specifications contain

`specCharacteristic` lists the parameters that configure the service. A parameter with `minCardinality` 1 is required, and one with `configurable` false is a fixed property of the service or follows from another parameter. Where they apply, a parameter has its allowed values or range, default, unit, and a `regex` for its format.

| Specification | Required | Optional | Not configurable |
|---|---|---|---|
| Vodafone Mobile Subscription | `simType`, `iccid`, `msisdn` | - | - |
| Vodafone Fibre Line | `installationAddressId`, `ontSerialNumber`, `vlanId` | - | `accessTechnology` |
| Vodafone Mobile Voice | `wifiCalling`, `voicemail`, `callBarring`, `roaming` | `callForwardingNumber` | - |
| Vodafone 5G Mobile Data | `dataAllowance`, `maxDownloadSpeed`, `apn`, `overLimitAction`, `roaming` | - | - |
| Vodafone SMS Messaging | `internationalSms`, `premiumSms`, `deliveryReports` | - | - |
| Vodafone eSIM Profile | `eid`, `deliveryMethod` | `confirmationCode` | - |
| Vodafone 3G Mobile Data | `dataAllowance`, `apn`, `roaming` | - | - |
| Vodafone IoT SIM Connectivity | `iccid`, `radioTechnology`, `apn`, `dataLimit`, `ipAddressing` | `allowedImei` | - |
| Vodafone Fibre Access | `installationAddressId`, `downloadSpeed`, `staticIpAddress` | `installationDate` | `uploadSpeed` |
| Vodafone Managed Home Wi-Fi | `installationAddressId`, `ssid`, `securityMode`, `extenderCount`, `guestNetwork` | - | - |
| Vodafone Home and Mobile Bundle | `activationMode`, `mobileBackup` | - | - |
| Partner Endpoint Protection | `accountEmail`, `deviceCount`, `operatingSystem`, `webFilterLevel` | - | - |
| Partner Cloud Backup | `accountEmail`, `storageSize`, `backupFrequency`, `retentionPeriod`, `dataRegion` | - | `encryption` |
| Partner Identity Monitoring | `monitoredEmail`, `alertChannel` | `monitoredPhoneNumber` | - |
| Partner Video Streaming | `accountEmail`, `videoQuality`, `simultaneousStreams`, `maturityRating` | - | - |
| Partner Music Streaming | `accountEmail`, `planType`, `audioQuality`, `offlineDevices`, `explicitContent` | - | - |
| Partner Entertainment Bundle | `accountEmail` | - | - |
| Partner Screen Repair | `deviceImei`, `deviceModel`, `repairAddressId`, `contactNumber`, `serviceLevel` | `appointmentDate` | - |

The other attributes that link or classify a specification are:

| Attribute | Use |
|---|---|
| `@type` | `CustomerFacingServiceSpecification` or `ResourceFacingServiceSpecification` |
| `serviceSpecRelationship` | `aggregation` from a bundle to each of its parts, `dependency` on a resource-facing service, and `substitution` from the retired 3G service to the 5G one |
| `resourceSpecification` | The resources that the service needs, such as a SIM or a router. Their ids are made up, because resource specifications belong to a Resource Catalog (TMF634), which this data does not include |

A bundle has only the parameters that concern it as a whole. Those of its parts are in their own specifications.

## Telling the catalogs apart

- Every name starts with `Vodafone` or `Partner`.
- Both catalogs carry an owner in `relatedParty`. So do the two resource-facing specifications, because no catalog contains them. The owner of any other resource comes from its links: catalog to category, category to candidate, candidate to specification, specification to service level.

A catalog lists only its top-level categories. Vodafone IoT Services names its parent in `parentId`, and the parent lists it in `category`. A candidate does not repeat which category lists it.

The owner is what [role-based access](../../README.md#role-based-access) uses. A role limited to the organization `example-partner` sees the partner catalog and everything in it, including its service levels, and nothing of Vodafone's.

## Running with Newman

```bash
npm install -g newman

# Load
newman run VodafoneAndPartner.postman_collection.json --env-var baseUrl=https://localhost/r1-servicecatalogmanagement/tmf-api/serviceCatalogManagement/v4 --insecure

# Clean up
newman run VodafoneAndPartner_Cleanup.postman_collection.json --env-var baseUrl=https://localhost/r1-servicecatalogmanagement/tmf-api/serviceCatalogManagement/v4 --insecure
```

Change `r1` in `baseUrl` to your Helm release name. The collections find the address of the Service Quality Management API from `baseUrl`. If it is somewhere else, set `qualityUrl` too. `--insecure` is only needed for a self-signed certificate, such as on `localhost`.

### Needs `servicecatalogapi:1.0.1` or later

`servicecatalogapi:1.0.0` refuses `specCharacteristic` and some other attributes in this data. DELETE returns 500 there, and PATCH stops the API process. All of it works from `servicecatalogapi:1.0.1`, which chart 1.0.5 uses. With the older image, the only way to remove the data is directly in MongoDB.

### Loading again

Loading twice creates a second copy, because the component assigns the ids. Run the cleanup first. It also removes what earlier versions of this data created under names that are no longer used, such as Vodafone Fibre 100 Access.

In Postman, import the collection, set its `baseUrl` variable and run every request in order with the Collection Runner.

### When access is enforced

Both collections need the token of a role with `ReadWrite` on the four catalog resources and the two service level resources for all organizations (`*`). Set it as the collection variable `accessToken` in Postman, or pass `--env-var accessToken=<token>` to Newman. The [access control test data](../AccessControl/README.md) has such a role and user, `access-test-catalog-admin`.

That test data also has the cases that these catalogs do not: a specification that both organizations offer, a reference from one organization to the other, and a catalog without an owner.
