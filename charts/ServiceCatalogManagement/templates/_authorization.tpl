{{/*
Checks security.authorization, and gives the mode: off, log or enforce.
*/}}
{{- define "servicecatalogmanagement.authorizationMode" -}}
{{- $auth := .Values.security.authorization -}}
{{- /* An unquoted off is a boolean in YAML */ -}}
{{- $mode := ternary "off" (toString $auth.mode) (eq (toString $auth.mode) "false") -}}
{{- if not (has $mode (list "off" "log" "enforce")) -}}
{{- fail "security.authorization.mode must be off, log or enforce" -}}
{{- end -}}
{{- if ne $mode "off" -}}
{{- if not .Values.permissionspec.enabled -}}
{{- fail "security.authorization needs the TMF672 API, so set permissionspec.enabled=true" -}}
{{- end -}}
{{- end -}}
{{- $mode -}}
{{- end -}}

{{/*
The environment variables that tell an API how to check tokens. Empty when the mode is off.
*/}}
{{- define "servicecatalogmanagement.authorizationEnv" -}}
{{- $mode := include "servicecatalogmanagement.authorizationMode" . -}}
{{- if ne $mode "off" -}}
- name: AUTHORIZATION_MODE
  value: {{ $mode | quote }}
{{- end -}}
{{- end -}}

{{/*
Where the APIs of the component read what each role may do. Empty when the mode is off.
*/}}
{{- define "servicecatalogmanagement.permissionsEnv" -}}
{{- if ne (include "servicecatalogmanagement.authorizationMode" .) "off" -}}
- name: AUTHORIZATION_PERMISSIONS_URL
  value: http://{{ .Release.Name }}-permissionspecapi:8080/{{ .Release.Name }}-{{ .Values.component.name }}/rolesAndPermissionsManagement/v5/permissionSpecificationSet
{{- end -}}
{{- end -}}

{{/*
NodePorts let callers go around the gateway, and reach MongoDB directly, so they are closed when access is enforced.
*/}}
{{- define "servicecatalogmanagement.serviceType" -}}
{{- if eq (include "servicecatalogmanagement.authorizationMode" .) "enforce" }}ClusterIP{{ else }}NodePort{{ end -}}
{{- end -}}
