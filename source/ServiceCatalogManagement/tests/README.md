# Service Catalog Management API tests

These tests start the component's own microservices as local processes and call them over HTTP, with a real MongoDB. They need Node.js 18 or later and no Kubernetes cluster.

```bash
docker run -d --name svcat-test-mongo -p 27017:27017 mongo:5.0.1
npm run install:services
npm test
```

Set `MONGODB_HOST` and `MONGODB_PORT` to use another MongoDB. Each run uses its own database and drops it at the end.

They cover create, list, retrieve, patch and delete for every resource of the TMF633, TMF657 and TMF701 APIs, the full TMF633 `ServiceSpecification` schema, the filters, and the events, from the hub to the metrics.

`authorization.test.js` covers role-based access to the TMF633 and TMF657 APIs: refused tokens, what each role sees and may change, which operations the entry point shows, and which events reach a listener. It signs its own tokens and stands in for Keycloak and the TMF672 API.

`component-client.test.js` covers calls to other components: the component's own token, renewing it, the Secret that appears later, and that no secret or token is logged.

`roles-api.test.js` covers the TMF672 API: who may read and change the permission sets, reading those of your own roles, the entry point, the health check, and what listeners are told.

To check a running component with a real Keycloak, use the data and the script in [`AccessControl/`](AccessControl/).

## TM Forum conformance test kits

The TMF633 and TMF657 kits are the `tmforumorg/tmf633-v4.0.0-ctk:1.0.1` and `tmforumorg/tmf657-v4.0.0-ctk:1.0.1` images on Docker Hub. Mount a `config.json` with the `url` of the API at `/config/config.json`, and a folder at `/app/reports` for the results.
