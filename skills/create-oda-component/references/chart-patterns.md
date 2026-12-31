# Helm Chart Patterns

Reference patterns for generating new ODA Component Helm charts. Reusable template files are bundled in this skill under `templates/charts/`.

## Directory Structure

```
charts/{ComponentName}/
├── Chart.yaml
├── values.yaml
└── templates/
    ├── component-{componentname}.yaml       # ODA Component CRD (most important)
    ├── deployment-{apiname}api.yaml         # One per API microservice
    ├── deployment-mongodb.yaml              # Standard MongoDB deployment
    ├── deployment-metricsapi.yaml           # Prometheus metrics deployment
    ├── deployment-rolemanagement.yaml       # Conditional PartyRole/PermissionSpec
    ├── service-{apiname}api.yaml            # One per API microservice
    ├── service-mongodb.yaml                 # MongoDB ClusterIP service
    ├── service-rolemanagement.yaml          # Role management service
    ├── service-registerallevents.yaml       # Metrics/events service (port 4000)
    ├── job-roleinitialization.yaml          # Role init job (runs once)
    ├── job-{component}initialization.yaml   # Component-specific init job
    └── persistentVolumeClaim-mongodb.yaml   # 5Gi MongoDB storage
```

---

## Chart.yaml Pattern

```yaml
apiVersion: v2
name: {componentnamelower}
description: A reference example {CODE}-{ComponentName} ODA Component
type: application
version: 1.0.0
appVersion: "1.0.0"
```

---

## values.yaml Pattern

```yaml
component:
  id: {TMFCXXX}
  name: {componentnamelower}                    # e.g. productcatalogmanagement
  functionalBlock: {FunctionalBlock}
  publicationDate: 2024-01-01T00:00:00.000Z
  version: "0.0.1"
  storageClassName: default
  apipolicy:
    apiKeyVerification:
      enabled: false
      location: "header"
    rateLimit:
      enabled: false
      identifier: "IP"
      limit: "6"
      interval: "pm"
    quota:
      identifier: ""
      limit: ""
    OASValidation:
      requestEnabled: false
      responseEnabled: false
      allowUnspecifiedHeaders: false
      allowUnspecifiedQueryParams: false
      allowUnspecifiedCookies: false
    CORS:
      enabled: false
      allowCredentials: false
      allowOrigins: "https://allowed-origin.com"
      handlePreflightRequests:
        enabled: false
        allowHeaders: "Accept, Content-Type"
        allowMethods: "GET, POST"
        maxAge: 36000
    template: ""

security:
  canvasSystemRole: canvasRole
  # The client that the Canvas creates for this component at the identity provider. The component signs
  # in with it to call other components, which decide what its roles allow
  componentClient:
    # The Secret with client_id and client_secret, which the Canvas's credentials operator creates.
    # Defaults to <release name>-<component name>-secret
    secretName: ""
    # The rest overrides what the Canvas says about the identity provider. Leave it empty
    #
    # The token endpoint, if it is not the one in the discovery document
    tokenUrl: ""
    # Some providers need a scope that says which API a token is for. This is the one for this
    # component's own APIs
    scope: ""
    # The scope for each API that the component calls, by the name of the dependent API
    scopes: {}

mongodb:
  port: 27017
  database: tmf

api:
  image: {dockerhub-namespace}/{componentname}api:1.0
  versionLabel: {componentname}api-1.0
  otlp:
    console:
      enabled: false
    protobuffCollector:
      enabled: true
      url: http://observability-opentelemetry-collector.monitoring.svc.cluster.local:4318/v1/traces

initialization:
  image: {dockerhub-namespace}/{componentnamelower}initialization:1.0.0

roleinitialization:
  image: {dockerhub-namespace}/{componentnamelower}-roleinitialization:1.0.0

metrics:
  image: {dockerhub-namespace}/{componentnamelower}metrics:1.0.0
  versionLabel: {componentnamelower}metrics-1.0.0

partyrole:
  image: tmforumodacanvas/partyroleapi:1.0.0   # shared image: organization and version from dockerbuild-config.yaml
  versionLabel: partyroleapi-1.0.0

permissionspec:
  image: tmforumodacanvas/permissionspecapi:1.0.0   # shared image: organization and version from dockerbuild-config.yaml
  versionLabel: permissionspecapi-1.0.0
  enabled: true                          # default: use permissionspec over partyrole

# Add one section per additional optional API:
# promotionmgmt:
#   image: {namespace}/{componentname}promotionapi:1.0
#   versionLabel: {componentname}promotionapi-1.0

canvasinfo:
  host: ""
  basepath: ""
```

---

## ODA Component CRD Template Pattern

This is the core template. Populate from the fetched specification YAML, translating static values into Helm template expressions.

```yaml
# templates/component-{componentname}.yaml
apiVersion: oda.tmforum.org/v1
kind: Component
metadata:
  name: {{.Release.Name}}-{{.Values.component.name}}
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  componentMetadata:
    id: {{.Values.component.id}}
    name: {{.Values.component.name}}
    functionalBlock: {{.Values.component.functionalBlock}}
    publicationDate: {{.Values.component.publicationDate}}
    status: specified
    version: {{.Values.component.version}}
    description: "{Description from specification YAML}"
    maintainers:
    - name: Your Name
      email: your.email@example.com
    owners:
    - name: Your Name
      email: your.email@example.com

  coreFunction:
    exposedAPIs:
    # MANDATORY API (required: true in spec) - always included
    - name: {apiname}
      specification:
      - url: "{spec url from specification YAML}"
      implementation: {{.Release.Name}}-{apishortname}api
      apiType: openapi
      id: {TMFXXX}
      gatewayConfiguration:
        apiKeyVerification: {{.Values.component.apipolicy.apiKeyVerification | toYaml | nindent 10}}
        rateLimit: {{.Values.component.apipolicy.rateLimit | toYaml | nindent 10}}
        quota: {{.Values.component.apipolicy.quota | toYaml | nindent 10}}
        OASValidation: {{.Values.component.apipolicy.OASValidation | toYaml | nindent 10}}
        CORS: {{.Values.component.apipolicy.CORS | toYaml | nindent 10}}
        template: "{{.Values.component.apipolicy.template}}"
      path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPathSegment}/v{n}
      developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPathSegment}/v{n}/docs
      port: 8080

    # OPTIONAL API (required: false in spec, user chose to include)
    {{- if .Values.{optionalapi}.enabled }}
    - name: {optionalapiname}
      specification:
      - url: "{spec url}"
      implementation: {{.Release.Name}}-{optionalapishortname}api
      apiType: openapi
      id: {TMFXXX}
      gatewayConfiguration:
        apiKeyVerification: {{.Values.component.apipolicy.apiKeyVerification | toYaml | nindent 10}}
        rateLimit: {{.Values.component.apipolicy.rateLimit | toYaml | nindent 10}}
        quota: {{.Values.component.apipolicy.quota | toYaml | nindent 10}}
        OASValidation: {{.Values.component.apipolicy.OASValidation | toYaml | nindent 10}}
        CORS: {{.Values.component.apipolicy.CORS | toYaml | nindent 10}}
        template: "{{.Values.component.apipolicy.template}}"
      path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{optionalapipath}/v{n}
      developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{optionalapipath}/v{n}/docs
      port: 8080
    {{- end }}

    # MCP Server (optional, only when MCPServer.enabled). The Component v1 CRD requires
    # `specification` on every exposed API, so the MCP fields go in a specification[]
    # entry; with them at the root the Component is refused (#90).
    {{- if .Values.component.MCPServer.enabled }}
    - name: {componentname}mcp
      specification:
      - implementation: {{.Release.Name}}-{componentname}mcp
        apiType: mcp
        path: /{{.Release.Name}}-{{.Values.component.name}}/mcp
        port: 8080
    {{- end }}

    dependentAPIs:
    {{- if .Values.component.dependentAPIs.enabled }}
    # Dependent APIs from the specification YAML
    - name: {dependentapiname}
      apiType: openapi
      id: {TMFYYY}
      specification:
      - url: {dependent api spec url}
    {{- else }}
      []
    {{- end }}

  eventNotification:
    publishedEvents: []
    subscribedEvents: []

  managementFunction:
    exposedAPIs:
    - name: metrics
      apiType: prometheus
      gatewayConfiguration:
        apiKeyVerification: {{.Values.component.apipolicy.apiKeyVerification | toYaml | nindent 10}}
        rateLimit: {{.Values.component.apipolicy.rateLimit | toYaml | nindent 10}}
        quota: {{.Values.component.apipolicy.quota | toYaml | nindent 10}}
        OASValidation: {{.Values.component.apipolicy.OASValidation | toYaml | nindent 10}}
        CORS: {{.Values.component.apipolicy.CORS | toYaml | nindent 10}}
        template: "{{.Values.component.apipolicy.template}}"
      implementation: {{.Release.Name}}-{{.Values.component.name}}-sm
      path: /{{.Release.Name}}-{{.Values.component.name}}/metrics
      port: 4000

  securityFunction:
    canvasSystemRole: {{ .Values.security.canvasSystemRole }}
    exposedAPIs:
    {{- if .Values.permissionspec.enabled }}
    - name: userrolesandpermissions
      specification:
      - url: "https://raw.githubusercontent.com/tmforum-oda/reference-example-components/master/source/ProductCatalog/permissionSpecificationSetMicroservice/implementation/api/TMF672-Roles_And_Permissions-v5.0.0.oas.yaml"
      implementation: {{.Release.Name}}-permissionspecapi
      apiType: openapi
      id: TMF672
      gatewayConfiguration:
        apiKeyVerification: {{.Values.component.apipolicy.apiKeyVerification | toYaml | nindent 10}}
        rateLimit: {{.Values.component.apipolicy.rateLimit | toYaml | nindent 10}}
        quota: {{.Values.component.apipolicy.quota | toYaml | nindent 10}}
        OASValidation: {{.Values.component.apipolicy.OASValidation | toYaml | nindent 10}}
        CORS: {{.Values.component.apipolicy.CORS | toYaml | nindent 10}}
        template: "{{.Values.component.apipolicy.template}}"
      path: /{{.Release.Name}}-{{.Values.component.name}}/rolesAndPermissionsManagement/v5
      developerUI: /{{.Release.Name}}-{{.Values.component.name}}/rolesAndPermissionsManagement/v5/docs
      port: 8080
    {{- else }}
    - name: partyrole
      specification:
      - url: "https://raw.githubusercontent.com/tmforum-apis/TMF669_PartyRole/master/TMF669-PartyRole-v4.0.0.swagger.json"
      implementation: {{.Release.Name}}-partyroleapi
      apiType: openapi
      id: TMF669
      gatewayConfiguration:
        apiKeyVerification: {{.Values.component.apipolicy.apiKeyVerification | toYaml | nindent 10}}
        rateLimit: {{.Values.component.apipolicy.rateLimit | toYaml | nindent 10}}
        quota: {{.Values.component.apipolicy.quota | toYaml | nindent 10}}
        OASValidation: {{.Values.component.apipolicy.OASValidation | toYaml | nindent 10}}
        CORS: {{.Values.component.apipolicy.CORS | toYaml | nindent 10}}
        template: "{{.Values.component.apipolicy.template}}"
      path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/partyRoleManagement/v4
      developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/partyRoleManagement/v4/docs
      port: 8080
    {{- end }}
```

---

## Deployment Template Pattern (API Microservice)

```yaml
# templates/deployment-{apiname}api.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{.Release.Name}}-{apishortname}api
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  replicas: 1
  selector:
    matchLabels:
      impl: {{.Release.Name}}-{apishortname}api
  template:
    metadata:
      labels:
        app: {{.Release.Name}}-{{.Values.component.name}}
        impl: {{.Release.Name}}-{apishortname}api
        version: {{.Values.api.versionLabel}}
    spec:
      {{- include "{componentname}.identityVolumes" . | nindent 6 }}
      containers:
      - name: {{.Release.Name}}-{apishortname}api
        image: {{.Values.api.image}}
        env:
        - name: RELEASE_NAME
          value: {{.Release.Name}}
        - name: COMPONENT_NAME
          value: {{.Release.Name}}-{{.Values.component.name}}
        - name: OTL_EXPORTER_CONSOLE_ENABLED
          value: "{{.Values.api.otlp.console.enabled}}"
        - name: OTL_EXPORTER_TRACE_PROTO_ENABLED
          value: "{{.Values.api.otlp.protobuffCollector.enabled}}"
        - name: OTL_EXPORTER_TRACE_PROTO_COLLECTOR_URL
          value: {{.Values.api.otlp.protobuffCollector.url}}
        - name: MONGODB_HOST
          value: {{.Release.Name}}-mongodb
        - name: MONGODB_PORT
          value: "{{.Values.mongodb.port}}"
        - name: MONGODB_DATABASE
          value: {{.Values.mongodb.database}}
        - name: NODE_ENV
          value: production
        - name: CANVAS_INFO_HOST_PORT
          value: "{{.Values.canvasinfo.host}}"
        - name: CANVAS_INFO_BASEPATH
          value: "{{.Values.canvasinfo.basepath}}"
        {{- include "{componentname}.identityEnv" . | nindent 8 }}
        {{- include "{componentname}.identityMounts" . | nindent 8 }}
        imagePullPolicy: Always
        ports:
        - name: {{.Release.Name}}-{abbrapi}
          containerPort: 8080
        startupProbe:
          httpGet:
            path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/{apiPathSegment}/v{n}/{primaryResource}
            port: 8080
          initialDelaySeconds: 10
          periodSeconds: 5
          failureThreshold: 30
```

The three `identity` lines let the API call other components as itself, with the client and the settings of the identity provider that the Canvas provides. Copy `templates/charts/templates/_component-client.tpl` into the chart, and replace `@@CHART@@` with the chart's name.

For the `startupProbe` path, use the first/primary resource from the API spec (e.g. `catalog` for ProductCatalog, `product` for ProductInventory).

---

## MongoDB Deployment (standard - reuse as-is)

```yaml
# templates/deployment-mongodb.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{.Release.Name}}-mongodb
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  replicas: 1
  selector:
    matchLabels:
      impl: {{.Release.Name}}-mongodb
  template:
    metadata:
      labels:
        impl: {{.Release.Name}}-mongodb
        app: {{.Release.Name}}-{{.Values.component.name}}
        version: mongo-latest
    spec:
      containers:
      - name: {{.Release.Name}}-mongodb
        image: mongo:5.0.1
        ports:
        - name: {{.Release.Name}}-mongodb
          containerPort: {{.Values.mongodb.port}}
        volumeMounts:
        - name: {{.Release.Name}}-mongodb-pv-storage
          mountPath: "/data/db"
      volumes:
      - name: {{.Release.Name}}-mongodb-pv-storage
        persistentVolumeClaim:
          claimName: {{.Release.Name}}-mongodb-pv-claim
```

---

## Service Template Pattern

```yaml
# templates/service-{apiname}api.yaml
apiVersion: v1
kind: Service
metadata:
  name: {{.Release.Name}}-{apishortname}api
  labels:
    app: {{.Release.Name}}-{{.Values.component.name}}
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  ports:
  - port: 8080
    targetPort: {{.Release.Name}}-{abbrapi}
    name: http-{{.Release.Name}}-{apishortname}api
  type: NodePort
  selector:
    impl: {{.Release.Name}}-{apishortname}api
```

```yaml
# templates/service-mongodb.yaml
apiVersion: v1
kind: Service
metadata:
  name: {{.Release.Name}}-mongodb
  labels:
    app: {{.Release.Name}}-{{.Values.component.name}}
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  ports:
  - port: {{.Values.mongodb.port}}
    targetPort: {{.Release.Name}}-mongodb
    name: http-{{.Release.Name}}-mongodb
  type: NodePort
  selector:
    impl: {{.Release.Name}}-mongodb
```

```yaml
# templates/service-registerallevents.yaml  (metrics service)
apiVersion: v1
kind: Service
metadata:
  name: {{.Release.Name}}-{{.Values.component.name}}-sm
  labels:
    app: {{.Release.Name}}-{{.Values.component.name}}
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  ports:
  - port: 4000
    targetPort: {{.Release.Name}}-prapi
    name: http-{{.Release.Name}}-metricsapi
  type: NodePort
  selector:
    impl: {{.Release.Name}}-metricsapi
```

---

## Job Templates

```yaml
# templates/job-roleinitialization.yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: {{.Release.Name}}-roleinitialization
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  template:
    metadata:
      labels:
        app: {{.Release.Name}}-roleinitialization
    spec:
      containers:
      - name: {{.Release.Name}}-roleinitialization
        image: {{.Values.roleinitialization.image}}
        env:
        - name: RELEASE_NAME
          value: {{.Release.Name}}
        - name: COMPONENT_NAME
          value: {{.Release.Name}}-{{.Values.component.name}}
        - name: USE_PERMISSION_SPEC
          value: "{{.Values.permissionspec.enabled}}"
        imagePullPolicy: Always
      restartPolicy: OnFailure
  backoffLimit: 10
```

```yaml
# templates/job-{componentname}initialization.yaml
{{/*
The release revision is in the name so that every helm upgrade runs the job again: a completed
Job doesn't run again, and its template can't be changed, so a new image version would make the
upgrade fail. Registering the listener again is safe, because the hub returns the existing one.
*/ -}}
apiVersion: batch/v1
kind: Job
metadata:
  name: {{.Release.Name}}-{componentname}initialization-{{.Release.Revision}}
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  template:
    metadata:
      labels:
        app: {{.Release.Name}}-{componentname}initialization
    spec:
      containers:
      - name: {{.Release.Name}}-{componentname}initialization
        image: {{.Values.initialization.image}}
        env:
        - name: RELEASE_NAME
          value: {{.Release.Name}}
        - name: COMPONENT_NAME
          value: {{.Release.Name}}-{{.Values.component.name}}
        imagePullPolicy: Always
      restartPolicy: OnFailure
  backoffLimit: 10
```

The role initialization Job keeps a fixed name. It must not run twice, because each run posts another `canvasRole` set.

---

## PersistentVolumeClaim (standard - reuse as-is)

```yaml
# templates/persistentVolumeClaim-mongodb.yaml
kind: PersistentVolumeClaim
apiVersion: v1
metadata:
  name: {{.Release.Name}}-mongodb-pv-claim
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  accessModes:
  - ReadWriteOnce
  resources:
    requests:
      storage: 5Gi
```

---

## Role Management Deployment (conditional)

Add a `deployment-rolemanagement.yaml` template with a conditional deployment:
- If `permissionspec.enabled=true`: deploy `permissionspecapi` image (TMF672)
- If `permissionspec.enabled=false`: deploy `partyroleapi` image (TMF669)

Reference `templates/charts/templates/deployment-rolemanagement.yaml` (bundled in this skill) for the exact template.

---

## Metrics Deployment (standard)

```yaml
# templates/deployment-metricsapi.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{.Release.Name}}-metricsapi
  labels:
    oda.tmforum.org/componentName: {{.Release.Name}}-{{.Values.component.name}}
spec:
  replicas: 1
  selector:
    matchLabels:
      impl: {{.Release.Name}}-metricsapi
  template:
    metadata:
      labels:
        app: {{.Release.Name}}-{{.Values.component.name}}
        impl: {{.Release.Name}}-metricsapi
    spec:
      containers:
      - name: {{.Release.Name}}-openmetrics
        image: {{.Values.metrics.image}}
        env:
        - name: RELEASE_NAME
          value: {{.Release.Name}}
        - name: COMPONENT_NAME
          value: {{.Release.Name}}-{{.Values.component.name}}
        imagePullPolicy: Always
        ports:
        - name: {{.Release.Name}}-prapi
          containerPort: 4000
```

---

## Naming in Helm Templates

Key naming conventions for Helm resources:

| Template placeholder | Meaning | Example |
|---------------------|---------|---------|
| `{componentname}` | lowercase component name | `servicecatalogmanagement` |
| `{ComponentName}` | PascalCase | `ServiceCatalogManagement` |
| `{apishortname}` | lowercase short API name | `svccat`, `prodcat`, `productinv` |
| `{abbrapi}` | port name (short, ≤15 chars) | `scapi`, `pcat`, `pivot` |
| `{apiPathSegment}` | path segment matching swagger basePath | `serviceCatalogManagement` |
| `{primaryResource}` | first resource name from API spec | `serviceSpecification`, `catalog` |

Use the `oda.tmforum.org/componentName` label on every Kubernetes resource — the ODA Canvas uses this label to identify resources belonging to the component.
