{{/*
How the component uses the identity provider of the Canvas, to check tokens and to sign in as itself
to call other components' APIs. The Canvas writes two objects after the pods have started, so both are
optional and mounted as files, and the APIs read them when they need them:
- a ConfigMap that describes the provider, from the identity operator
- a Secret with the id and the secret of the component's client, from the credentials operator
The environment variables only override the ConfigMap, for a Canvas that does not write it.
*/}}
{{- define "productordercaptureandvalidation.identityEnv" -}}
- name: IDENTITY_DIR
  value: /var/run/config/identity
- name: COMPONENT_CLIENT_DIR
  value: /var/run/secrets/component-client
{{- $auth := .Values.security.authorization | default dict }}
{{- $client := .Values.security.componentClient }}
{{- range $name, $value := dict
  "AUTHORIZATION_ISSUER" $auth.issuer
  "OIDC_DISCOVERY_URL" $auth.discoveryUrl
  "AUTHORIZATION_JWKS_URL" $auth.jwksUrl
  "AUTHORIZATION_ROLES_CLAIM" $auth.rolesClaim
  "AUTHORIZATION_AUDIENCE" $auth.audience
  "COMPONENT_CLIENT_TOKEN_URL" $client.tokenUrl
  "COMPONENT_CLIENT_SCOPE" $client.scope
}}
{{- with $value }}
- name: {{ $name }}
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- with $client.scopes }}
- name: COMPONENT_CLIENT_SCOPES
  value: {{ toJson . | quote }}
{{- end }}
{{- end -}}

{{- define "productordercaptureandvalidation.identityMounts" -}}
volumeMounts:
- name: identity
  mountPath: /var/run/config/identity
  readOnly: true
- name: component-client
  mountPath: /var/run/secrets/component-client
  readOnly: true
{{- end -}}

{{- define "productordercaptureandvalidation.identityVolumes" -}}
{{- $component := printf "%s-%s" .Release.Name .Values.component.name -}}
volumes:
- name: identity
  configMap:
    name: {{ (.Values.security.authorization | default dict).configMapName | default (printf "%s-identity" $component) }}
    optional: true
- name: component-client
  secret:
    secretName: {{ .Values.security.componentClient.secretName | default (printf "%s-secret" $component) }}
    optional: true
{{- end -}}
