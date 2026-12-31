{{/* The component's name. Every ODA Component is named <release>-<component>. */}}
{{- define "servicecatalogui.componentName" -}}
{{ .Release.Name }}-{{ .Values.component.name }}
{{- end }}

{{/* The path that the interface is served under, without a trailing slash. Empty means the root. */}}
{{- define "servicecatalogui.basePath" -}}
{{- $path := .Values.basePath | default (ternary (printf "%s/ui" (include "servicecatalogui.componentName" .)) "" .Values.component.enabled) | trimAll "/" -}}
{{- with $path }}/{{ . }}{{ end -}}
{{- end }}

{{- define "servicecatalogui.metricsPath" -}}
{{ if .Values.component.enabled }}/{{ include "servicecatalogui.componentName" . }}{{ end }}/metrics
{{- end }}

{{/* Whether the Canvas publishes the interface and sets up its sign-in. Empty means no. */}}
{{- define "servicecatalogui.usesExposedUI" -}}
{{- if and .Values.component.enabled .Values.gateway.enabled .Values.exposedUI.enabled (.Capabilities.APIVersions.Has "oda.tmforum.org/v1alpha1/ExposedUI") }}true{{ end -}}
{{- end }}

{{- define "servicecatalogui.exposedUIName" -}}
{{ include "servicecatalogui.componentName" . }}-ui
{{- end }}
