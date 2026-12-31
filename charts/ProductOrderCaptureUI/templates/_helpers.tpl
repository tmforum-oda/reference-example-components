{{/* The component's name. Every ODA Component is named <release>-<component>. */}}
{{- define "productordercaptureui.componentName" -}}
{{ .Release.Name }}-{{ .Values.component.name }}
{{- end }}

{{/* The path that the interface is served under, without a trailing slash. Empty means the root. */}}
{{- define "productordercaptureui.basePath" -}}
{{- $path := .Values.basePath | default (ternary (printf "%s/ui" (include "productordercaptureui.componentName" .)) "" .Values.component.enabled) | trimAll "/" -}}
{{- with $path }}/{{ . }}{{ end -}}
{{- end }}

{{- define "productordercaptureui.metricsPath" -}}
{{ if .Values.component.enabled }}/{{ include "productordercaptureui.componentName" . }}{{ end }}/metrics
{{- end }}

{{/* Whether the Canvas publishes the interface and sets up its sign-in. Empty means no. */}}
{{- define "productordercaptureui.usesExposedUI" -}}
{{- if and .Values.component.enabled .Values.gateway.enabled .Values.exposedUI.enabled (.Capabilities.APIVersions.Has "oda.tmforum.org/v1alpha1/ExposedUI") }}true{{ end -}}
{{- end }}

{{- define "productordercaptureui.exposedUIName" -}}
{{ include "productordercaptureui.componentName" . }}-ui
{{- end }}

{{/*
Without a Canvas: where the APIs are, as JSON for UPSTREAMS. An address that is not set is built from the
component's release name, its Service and its path.
*/}}
{{- define "productordercaptureui.upstreams" -}}
{{- $upstreams := dict -}}
{{- range $key, $settings := .Values.components -}}
{{- $component := $settings.componentName | default (printf "%s-%s" $settings.releaseName $settings.name) -}}
{{- $apis := dict -}}
{{- range $api, $address := $settings.apis -}}
{{- $url := $address.url -}}
{{- if and (not $url) (not $address.service) -}}{{- fail (printf "components.%s.apis.%s.url is required without a Canvas" $key $api) -}}{{- end -}}
{{- $_ := set $apis $api ($url | default (printf "http://%s-%s:%v/%s%s" $settings.releaseName $address.service $address.port $component $address.path)) -}}
{{- end -}}
{{- $_ := set $upstreams $key (dict "component" $component "apis" $apis) -}}
{{- end -}}
{{- toJson $upstreams -}}
{{- end }}
