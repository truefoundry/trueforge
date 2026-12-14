{{/*
Expand the name of the chart.
*/}}
{{- define "trueforge.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.

Always `{release}-{name}` (unless fullnameOverride). The usual Helm
`contains` collapse is skipped so a parent that dials
`{{ .Release.Name }}-trueforge` keeps working when the release name
itself contains "trueforge".
*/}}
{{- define "trueforge.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/*
Server object name derived from trueforge.fullname (`{fullname}-server`).
The base is trimmed to leave room for the suffix, so it survives the 63
character limit; truncating after appending would collapse the server and
controller names onto each other for long release names.
*/}}
{{- define "trueforge.server.fullname" -}}
{{- printf "%s-server" (include "trueforge.fullname" . | trunc 56 | trimSuffix "-") }}
{{- end }}

{{/*
Controller Deployment name (`{fullname}-controller`), truncated the same way
as trueforge.server.fullname so the suffix always survives.
*/}}
{{- define "trueforge.controller.fullname" -}}
{{- printf "%s-controller" (include "trueforge.fullname" . | trunc 52 | trimSuffix "-") }}
{{- end }}

{{/*
Chart name and version as used by the chart label.
*/}}
{{- define "trueforge.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels.
*/}}
{{- define "trueforge.labels" -}}
{{- $base := dict "helm.sh/chart" (include "trueforge.chart" .) "app.kubernetes.io/managed-by" .Release.Service -}}
{{- if .Chart.AppVersion -}}
{{- $_ := set $base "app.kubernetes.io/version" (.Chart.AppVersion | toString) -}}
{{- end -}}
{{- $selector := include "trueforge.selectorLabels" . | fromYaml -}}
{{- toYaml (mergeOverwrite $base (deepCopy (.Values.global.labels | default dict)) (deepCopy .Values.commonLabels) $selector) -}}
{{- end }}

{{/*
Annotations applied to every rendered object.
*/}}
{{- define "trueforge.annotations" -}}
{{- $merged := mergeOverwrite (deepCopy (.Values.global.annotations | default dict)) (deepCopy .Values.commonAnnotations) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{/*
Pod labels / annotations, global merged under the chart's own.
*/}}
{{- define "trueforge.podLabels" -}}
{{- $merged := mergeOverwrite (deepCopy (.Values.global.podLabels | default dict)) (deepCopy .Values.podLabels) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{- define "trueforge.podAnnotations" -}}
{{- $merged := mergeOverwrite (deepCopy (.Values.global.podAnnotations | default dict)) (deepCopy .Values.podAnnotations) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{/*
ServiceMonitor labels. Chart labels first, then serviceMonitor.labels, so a
parent can add the label its Prometheus selects on.
*/}}
{{- define "trueforge.serviceMonitor.labels" -}}
{{- $merged := mergeOverwrite (include "trueforge.labels" . | fromYaml) (deepCopy (.Values.serviceMonitor.labels | default dict)) -}}
{{- toYaml $merged -}}
{{- end }}

{{/*
ServiceMonitor annotations. Common annotations first, then serviceMonitor.annotations.
*/}}
{{- define "trueforge.serviceMonitor.annotations" -}}
{{- $merged := mergeOverwrite (include "trueforge.annotations" . | fromYaml) (deepCopy (.Values.serviceMonitor.annotations | default dict)) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{/*
Selector labels.
*/}}
{{- define "trueforge.selectorLabels" -}}
app.kubernetes.io/name: {{ include "trueforge.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Controller selector labels. A distinct app name (…-controller) keeps the server
Service (which selects trueforge.selectorLabels) from ever routing HTTP traffic
to controller pods, which run no HTTP server.
*/}}
{{- define "trueforge.controller.selectorLabels" -}}
app.kubernetes.io/name: {{ include "trueforge.name" . }}-controller
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Controller labels.
*/}}
{{- define "trueforge.controller.labels" -}}
{{- $base := dict "helm.sh/chart" (include "trueforge.chart" .) "app.kubernetes.io/managed-by" .Release.Service "app.kubernetes.io/component" "controller" -}}
{{- if .Chart.AppVersion -}}
{{- $_ := set $base "app.kubernetes.io/version" (.Chart.AppVersion | toString) -}}
{{- end -}}
{{- $selector := include "trueforge.controller.selectorLabels" . | fromYaml -}}
{{- toYaml (mergeOverwrite $base (deepCopy (.Values.global.labels | default dict)) (deepCopy .Values.commonLabels) $selector) -}}
{{- end }}

{{/*
In-cluster server API URL (SERVER_URL). Defaults to the in-cluster server
Service when controller.serverUrl is empty (https when mtls is enabled).
*/}}
{{- define "trueforge.serverUrl" -}}
{{- if .Values.controller.serverUrl -}}
{{- .Values.controller.serverUrl -}}
{{- else -}}
{{- printf "%s://%s:%v" (ternary "https" "http" .Values.mtls.enabled) (include "trueforge.server.fullname" .) .Values.service.port -}}
{{- end -}}
{{- end }}

{{/*
Service account name.
*/}}
{{- define "trueforge.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "trueforge.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Container image reference; tag falls back to the chart appVersion.
*/}}
{{- define "trueforge.image" -}}
{{- $globalImage := .Values.global.image | default dict -}}
{{- $registry := .Values.image.registry | default ($globalImage.registry | default "tfy.jfrog.io") -}}
{{- $tag := .Values.image.tag | default .Chart.AppVersion -}}
{{- printf "%s/%s:%s" $registry .Values.image.repository $tag -}}
{{- end }}

{{/*
True when .value is an inline scalar (string or number), not a valueFrom map.
Used so NOTES / helpers can print "postgres.svc" and skip secretKeyRef maps.
*/}}
{{- define "trueforge.isLiteralString" -}}
{{- $v := index . "value" -}}
{{- if and (kindIs "string" $v) (ne $v "") -}}true{{- end -}}
{{- end }}

{{/*
Fail unless .value is a non-empty string, a number, or a map with valueFrom.
Expects dict with keys "name" and "value".
*/}}
{{- define "trueforge.requireStringOrValueFrom" -}}
{{- $v := index . "value" -}}
{{- $name := index . "name" -}}
{{- if kindIs "string" $v -}}
{{- if eq $v "" -}}{{- fail (printf "%s is required (string, number, or valueFrom.secretKeyRef)" $name) -}}{{- end -}}
{{- else if or (kindIs "int" $v) (kindIs "int64" $v) (kindIs "float64" $v) -}}
{{- else if kindIs "map" $v -}}
{{- if not $v.valueFrom -}}{{- fail (printf "%s map must set valueFrom" $name) -}}{{- end -}}
{{- else -}}
{{- fail (printf "%s must be a string, number, or valueFrom object" $name) -}}
{{- end -}}
{{- end }}

{{/*
Literal Postgres host/user/database for NOTES and bundled-subchart env.
Empty when the field is a valueFrom map (external secret/configmap).
*/}}
{{- define "trueforge.postgres.host" -}}
{{- if .Values.postgresql.enabled -}}
{{- printf "%s-postgresql" .Release.Name -}}
{{- else if eq (include "trueforge.isLiteralString" (dict "value" .Values.externalPostgres.host)) "true" -}}
{{- .Values.externalPostgres.host -}}
{{- end -}}
{{- end }}

{{- define "trueforge.postgres.user" -}}
{{- if .Values.postgresql.enabled -}}
{{- .Values.postgresql.auth.username -}}
{{- else if eq (include "trueforge.isLiteralString" (dict "value" .Values.externalPostgres.user)) "true" -}}
{{- .Values.externalPostgres.user -}}
{{- end -}}
{{- end }}

{{- define "trueforge.postgres.database" -}}
{{- if .Values.postgresql.enabled -}}
{{- .Values.postgresql.auth.database -}}
{{- else if eq (include "trueforge.isLiteralString" (dict "value" .Values.externalPostgres.database)) "true" -}}
{{- .Values.externalPostgres.database -}}
{{- end -}}
{{- end }}

{{/*
Name of the Secret holding the Postgres password when using the bundled
postgresql subchart (existingSecret override or <release>-postgresql).
*/}}
{{- define "trueforge.postgres.secretName" -}}
{{- default (printf "%s-postgresql" .Release.Name) .Values.postgresql.auth.existingSecret -}}
{{- end }}

{{/*
Bitnami redis fullname (mirrors common.names.fullname) so REDIS_HOST tracks
redis.nameOverride / redis.fullnameOverride.
*/}}
{{- define "trueforge.redis.fullname" -}}
{{- if .Values.redis.fullnameOverride -}}
{{- .Values.redis.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default "redis" .Values.redis.nameOverride -}}
{{- $releaseName := regexReplaceAll "(-?[^a-z\\d\\-])+-?" (lower .Release.Name) "-" -}}
{{- if contains $name $releaseName -}}
{{- $releaseName | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" $releaseName $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end }}

{{- define "trueforge.redis.bundledUrl" -}}
{{- printf "redis://%s-master:6379" (include "trueforge.redis.fullname" .) -}}
{{- end }}

{{/*
Tier name (small | medium | large), or empty.
resourceTierOverride wins over global.resourceTier.
resourceTier is the same override when resourceTierOverride is empty.
An explicit resources table is applied later and replaces this preset.
*/}}
{{- define "trueforge.resourceTier" -}}
{{- $override := .Values.resourceTierOverride | default .Values.resourceTier | default "" | toString | trim -}}
{{- $fromGlobal := "" -}}
{{- with .Values.global -}}
{{- $fromGlobal = .resourceTier | default "" | toString | trim -}}
{{- end -}}
{{- $tier := $override | default $fromGlobal -}}
{{- if $tier -}}
{{- if not (has $tier (list "small" "medium" "large")) -}}
{{- fail (printf "resourceTier must be small, medium, or large (got %q)" $tier) -}}
{{- end -}}
{{- $tier -}}
{{- end -}}
{{- end }}

{{/*
Server replica count. An explicit server.replicaCount wins (including 0 to
scale down); otherwise the resource tier decides (small=1, medium=2, large=3),
falling back to 1 when no tier is set. Use kindIs so integer 0 is not treated
as unset (if/with treat 0 as falsy).
*/}}
{{- define "trueforge.replicas" -}}
{{- $tier := include "trueforge.resourceTier" . | trim -}}
{{- $count := .Values.server.replicaCount -}}
{{- if or (kindIs "int" $count) (kindIs "int64" $count) (kindIs "float64" $count) -}}
{{- $count | int -}}
{{- else if eq $tier "small" -}}
1
{{- else if eq $tier "medium" -}}
2
{{- else if eq $tier "large" -}}
3
{{- else -}}
1
{{- end -}}
{{- end }}

{{- define "trueforge.defaultResources.small" -}}
requests:
  cpu: 50m
  memory: 128Mi
  ephemeral-storage: 128Mi
limits:
  cpu: 100m
  memory: 256Mi
  ephemeral-storage: 256Mi
{{- end }}

{{- define "trueforge.defaultResources.medium" -}}
requests:
  cpu: 100m
  memory: 256Mi
  ephemeral-storage: 256Mi
limits:
  cpu: 200m
  memory: 512Mi
  ephemeral-storage: 512Mi
{{- end }}

{{- define "trueforge.defaultResources.large" -}}
requests:
  cpu: 500m
  memory: 512Mi
  ephemeral-storage: 512Mi
limits:
  cpu: 1000m
  memory: 1024Mi
  ephemeral-storage: 1024Mi
{{- end }}

{{- define "trueforge.controller.defaultResources.small" -}}
requests:
  cpu: 50m
  memory: 128Mi
  ephemeral-storage: 128Mi
limits:
  cpu: 100m
  memory: 256Mi
  ephemeral-storage: 256Mi
{{- end }}

{{- define "trueforge.controller.defaultResources.medium" -}}
requests:
  cpu: 100m
  memory: 256Mi
  ephemeral-storage: 128Mi
limits:
  cpu: 200m
  memory: 512Mi
  ephemeral-storage: 256Mi
{{- end }}

{{- define "trueforge.controller.defaultResources.large" -}}
requests:
  cpu: 500m
  memory: 512Mi
  ephemeral-storage: 128Mi
limits:
  cpu: 1000m
  memory: 1024Mi
  ephemeral-storage: 256Mi
{{- end }}

{{/*
Requests/limits for one workload. A set resources table is used as-is.
Otherwise the tier preset is used whole. Empty tier falls back to small.
Expects: root, prefix, tier, explicit.
*/}}
{{- define "trueforge.explicitOrTierResources" -}}
{{- if .explicit -}}
{{- toYaml .explicit -}}
{{- else -}}
{{- $tier := .tier | default "small" -}}
{{- if eq $tier "small" -}}
{{- include (printf "%s.small" .prefix) .root -}}
{{- else if eq $tier "medium" -}}
{{- include (printf "%s.medium" .prefix) .root -}}
{{- else if eq $tier "large" -}}
{{- include (printf "%s.large" .prefix) .root -}}
{{- else -}}
{{- fail (printf "resourceTier must be small, medium, or large (got %q)" $tier) -}}
{{- end -}}
{{- end -}}
{{- end }}

{{/*
Server requests/limits. server.resources replaces the tier preset.
*/}}
{{- define "trueforge.resources" -}}
{{- include "trueforge.explicitOrTierResources" (dict "root" . "prefix" "trueforge.defaultResources" "tier" (include "trueforge.resourceTier" . | trim) "explicit" .Values.server.resources) -}}
{{- end }}

{{/*
Controller requests/limits. controller.resources replaces the tier preset.
Replica count is always 1, even when a tier is set.
*/}}
{{- define "trueforge.controller.resources" -}}
{{- include "trueforge.explicitOrTierResources" (dict "root" . "prefix" "trueforge.controller.defaultResources" "tier" (include "trueforge.resourceTier" . | trim) "explicit" .Values.controller.resources) -}}
{{- end }}

{{- define "trueforge.tmpEmptyDirSizeLimit" -}}
{{- $merged := include "trueforge.resources" . | fromYaml | default dict -}}
{{- index ($merged.limits | default dict) "ephemeral-storage" -}}
{{- end }}

{{- define "trueforge.controller.tmpEmptyDirSizeLimit" -}}
{{- $merged := include "trueforge.controller.resources" . | fromYaml | default dict -}}
{{- index ($merged.limits | default dict) "ephemeral-storage" -}}
{{- end }}

{{/*
True when a value is a `${k8s-secret/...}` reference string.
*/}}
{{- define "trueforge.env.isSecretRef" -}}
{{- $v := index . "value" -}}
{{- if and (kindIs "string" $v) (hasPrefix "${k8s-secret/" $v) -}}true{{- end -}}
{{- end }}

{{/*
JSON `valueFrom` body from a `${k8s-secret/<secret>/<key>}` reference. The key
must not contain `/` (the split is on `/`). Lets a value carry a secretKeyRef
as a plain string, which is the only shape a parent chart can override (Helm
refuses to replace a map with a scalar).
Expects: field (values path for errors), value.
*/}}
{{- define "trueforge.env.k8sSecretRef" -}}
{{- $field := index . "field" -}}
{{- $value := index . "value" -}}
{{- $prefix := "${k8s-secret/" -}}
{{- $secret := "" -}}
{{- $key := "" -}}
{{- if and (kindIs "string" $value) (hasPrefix $prefix $value) (hasSuffix "}" $value) -}}
{{- $body := trimSuffix "}" (trimPrefix $prefix $value) -}}
{{- if and $body (not (contains "}" $body)) (eq (printf "%s%s}" $prefix $body) $value) -}}
{{- $parts := regexSplit "/" $body -1 -}}
{{- if eq (len $parts) 2 -}}
{{- if and (index $parts 0) (index $parts 1) -}}
{{- $secret = index $parts 0 -}}
{{- $key = index $parts 1 -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- if and $secret $key -}}
{{- dict "secretKeyRef" (dict "name" $secret "key" $key "optional" true) | toJson -}}
{{- else -}}
{{- fail (printf "%s has an invalid secret reference %q; use ${k8s-secret/<secret>/<key>}. The key must not contain /" $field $value) -}}
{{- end -}}
{{- end }}

{{/*
JSON env entry from a string | { valueFrom: ... } field.
Expects: name (env var), field (values path for errors), value.
Literals become env value; valueFrom maps are passed through; `${k8s-secret/...}`
strings become a secretKeyRef. The chart creates no Secrets either way.
*/}}
{{- define "trueforge.env.fromStringOrValueFrom" -}}
{{- $name := index . "name" -}}
{{- $field := index . "field" -}}
{{- $value := index . "value" -}}
{{- include "trueforge.requireStringOrValueFrom" (dict "name" $field "value" $value) -}}
{{- if kindIs "map" $value -}}
{{- dict "name" $name "valueFrom" $value.valueFrom | toJson -}}
{{- else if include "trueforge.env.isSecretRef" (dict "value" $value) -}}
{{- dict "name" $name "valueFrom" (include "trueforge.env.k8sSecretRef" (dict "field" $field "value" $value) | fromJson) | toJson -}}
{{- else -}}
{{- dict "name" $name "value" ($value | toString) | toJson -}}
{{- end -}}
{{- end }}

{{/*
One env entry from the `env` map. Scalars become a literal value, a map must
carry valueFrom and is passed through untouched, and a `${k8s-secret/...}`
string becomes a secretKeyRef.
*/}}
{{- define "trueforge.env.item" -}}
{{- $name := index . "name" -}}
{{- $value := index . "value" -}}
{{- if kindIs "map" $value -}}
{{- if not $value.valueFrom -}}{{- fail (printf "env.%s must set valueFrom when given as a map" $name) -}}{{- end -}}
{{- dict "name" $name "valueFrom" $value.valueFrom | toJson -}}
{{- else if include "trueforge.env.isSecretRef" (dict "value" $value) -}}
{{- dict "name" $name "valueFrom" (include "trueforge.env.k8sSecretRef" (dict "field" (printf "env.%s" $name) "value" $value) | fromJson) | toJson -}}
{{- else -}}
{{- dict "name" $name "value" ($value | toString) | toJson -}}
{{- end -}}
{{- end }}

{{/*
Env list shared by the server and controller containers (YAML). Validates
required string|valueFrom fields, wires bundled Postgres/Redis, optional OIDC,
the env map, and mTLS.
*/}}
{{- define "trueforge.env" -}}
{{- $env := list -}}
{{- $env = append $env (dict "name" "NODE_ENV" "value" "production") -}}
{{- $env = append $env (dict "name" "PORT" "value" (.Values.server.port | toString)) -}}
{{- $env = append $env (dict "name" "PUBLIC_BASE_URL" "value" .Values.server.publicBaseUrl) -}}
{{- $env = append $env (dict "name" "SERVER_URL" "value" (include "trueforge.serverUrl" .)) -}}
{{- $env = append $env (dict "name" "STANDALONE" "value" "false") -}}
{{- $env = append $env (dict "name" "GRACEFUL_TIMEOUT_SECONDS" "value" (.Values.server.gracefulTimeoutSeconds | toString)) -}}

{{- $externalRedis := .Values.externalRedis | default dict -}}
{{- $sentinel := $externalRedis.sentinel | default dict -}}
{{- $auth := $externalRedis.auth | default dict -}}
{{- $tls := $externalRedis.tls | default dict -}}
{{- $sentinelEnabled := eq (toString ($sentinel.enabled | default false)) "true" -}}
{{- $tlsEnabled := eq (toString ($tls.enabled | default false)) "true" -}}
{{- if and .Values.redis.enabled $externalRedis.enabled -}}
{{- fail "redis.enabled and externalRedis.enabled are mutually exclusive" -}}
{{- end -}}
{{- if .Values.redis.enabled -}}
{{- $env = append $env (dict "name" "REDIS_URL" "value" (include "trueforge.redis.bundledUrl" .)) -}}
{{- else if $externalRedis.enabled -}}
{{- $envMap := .Values.env | default dict -}}
{{- $envHost := index $envMap "REDIS_HOST" | default "" -}}
{{- $envSentinelNodes := index $envMap "REDIS_SENTINEL_NODES" | default "" -}}
{{- $envTransport := or (and (kindIs "string" $envHost) $envHost) (and (kindIs "string" $envSentinelNodes) $envSentinelNodes) -}}
{{- if and $sentinelEnabled (or $externalRedis.url $externalRedis.host) -}}
{{- fail "externalRedis.sentinel cannot be combined with externalRedis.url or externalRedis.host" -}}
{{- end -}}
{{- if and $externalRedis.url $externalRedis.host -}}
{{- fail "externalRedis.url and externalRedis.host are mutually exclusive" -}}
{{- end -}}
{{- if and (not $sentinelEnabled) (not $externalRedis.url) (not $externalRedis.host) (not $envTransport) -}}
{{- fail "externalRedis.url, externalRedis.host, or externalRedis.sentinel is required when env does not set REDIS_HOST or REDIS_SENTINEL_NODES" -}}
{{- end -}}
{{- if and (not $sentinelEnabled) $externalRedis.url (or $auth.username $auth.password (ne (($externalRedis.db | default 0) | toString) "0")) -}}
{{- fail "externalRedis.auth and a non-zero externalRedis.db are ignored when externalRedis.url is set; encode them in the url or use host mode" -}}
{{- end -}}
{{- if and (not $sentinelEnabled) (not $externalRedis.url) (not $externalRedis.host) -}}
{{- /* Transport comes from env.REDIS_HOST or env.REDIS_SENTINEL_NODES. */ -}}
{{- else if $sentinelEnabled -}}
{{- $_ := required "externalRedis.sentinel.nodes is required when externalRedis.sentinel.enabled is true" (join "," $sentinel.nodes) -}}
{{- $_ := required "externalRedis.sentinel.masterName is required when externalRedis.sentinel.enabled is true" $sentinel.masterName -}}
{{- $env = append $env (dict "name" "REDIS_SENTINEL_ENABLED" "value" "true") -}}
{{- $env = append $env (dict "name" "REDIS_SENTINEL_NODES" "value" (join "," $sentinel.nodes)) -}}
{{- $env = append $env (dict "name" "REDIS_SENTINEL_MASTER_NAME" "value" $sentinel.masterName) -}}
{{- $env = append $env (dict "name" "REDIS_DB" "value" (($externalRedis.db | default 0) | toString)) -}}
{{- if $auth.username -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_USERNAME" "field" "externalRedis.auth.username" "value" $auth.username) | fromJson) -}}
{{- end -}}
{{- if $auth.password -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_PASSWORD" "field" "externalRedis.auth.password" "value" $auth.password) | fromJson) -}}
{{- end -}}
{{- $sentinelAuth := $sentinel.auth | default dict -}}
{{- if $sentinelAuth.username -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_SENTINEL_USERNAME" "field" "externalRedis.sentinel.auth.username" "value" $sentinelAuth.username) | fromJson) -}}
{{- end -}}
{{- if $sentinelAuth.password -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_SENTINEL_PASSWORD" "field" "externalRedis.sentinel.auth.password" "value" $sentinelAuth.password) | fromJson) -}}
{{- end -}}
{{- else if $externalRedis.url -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_URL" "field" "externalRedis.url" "value" $externalRedis.url) | fromJson) -}}
{{- else -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_HOST" "field" "externalRedis.host" "value" $externalRedis.host) | fromJson) -}}
{{- $env = append $env (dict "name" "REDIS_PORT" "value" (($externalRedis.port | default 6379) | toString)) -}}
{{- $env = append $env (dict "name" "REDIS_DB" "value" (($externalRedis.db | default 0) | toString)) -}}
{{- if $auth.username -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_USERNAME" "field" "externalRedis.auth.username" "value" $auth.username) | fromJson) -}}
{{- end -}}
{{- if $auth.password -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_PASSWORD" "field" "externalRedis.auth.password" "value" $auth.password) | fromJson) -}}
{{- end -}}
{{- end -}}
{{- if or $sentinelEnabled $externalRedis.url $externalRedis.host -}}
{{- $env = append $env (dict "name" "REDIS_TLS_ENABLED" "value" (ternary "true" "false" $tlsEnabled)) -}}
{{- if $tlsEnabled -}}
{{- $rejectUnauthorized := true -}}
{{- if hasKey $tls "rejectUnauthorized" -}}
{{- $rejectUnauthorized = eq (toString $tls.rejectUnauthorized) "true" -}}
{{- end -}}
{{- $env = append $env (dict "name" "REDIS_TLS_REJECT_UNAUTHORIZED" "value" (ternary "true" "false" $rejectUnauthorized)) -}}
{{- if $tls.caCert -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_TLS_CA_CERT" "field" "externalRedis.tls.caCert" "value" $tls.caCert) | fromJson) -}}
{{- end -}}
{{- if $tls.serverName -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_TLS_SERVERNAME" "field" "externalRedis.tls.serverName" "value" $tls.serverName) | fromJson) -}}
{{- end -}}
{{- if $tls.cert -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_TLS_CERT" "field" "externalRedis.tls.cert" "value" $tls.cert) | fromJson) -}}
{{- end -}}
{{- if $tls.key -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_TLS_KEY" "field" "externalRedis.tls.key" "value" $tls.key) | fromJson) -}}
{{- end -}}
{{- if $tls.keyPassphrase -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "REDIS_TLS_KEY_PASSPHRASE" "field" "externalRedis.tls.keyPassphrase" "value" $tls.keyPassphrase) | fromJson) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- else -}}
{{- fail "set redis.enabled or externalRedis.enabled" -}}
{{- end -}}

{{- if .Values.postgresql.enabled -}}
{{- $env = append $env (dict "name" "POSTGRES_HOST" "value" (include "trueforge.postgres.host" .)) -}}
{{- $env = append $env (dict "name" "POSTGRES_PORT" "value" "5432") -}}
{{- $env = append $env (dict "name" "POSTGRES_DB" "value" (include "trueforge.postgres.database" .)) -}}
{{- $env = append $env (dict "name" "POSTGRES_USER" "value" (include "trueforge.postgres.user" .)) -}}
{{- $env = append $env (dict "name" "POSTGRES_PASSWORD" "valueFrom" (dict "secretKeyRef" (dict "name" (include "trueforge.postgres.secretName" .) "key" "password"))) -}}
{{- else -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "POSTGRES_HOST" "field" "externalPostgres.host" "value" .Values.externalPostgres.host) | fromJson) -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "POSTGRES_PORT" "field" "externalPostgres.port" "value" .Values.externalPostgres.port) | fromJson) -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "POSTGRES_DB" "field" "externalPostgres.database" "value" .Values.externalPostgres.database) | fromJson) -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "POSTGRES_USER" "field" "externalPostgres.user" "value" .Values.externalPostgres.user) | fromJson) -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "POSTGRES_PASSWORD" "field" "externalPostgres.password" "value" .Values.externalPostgres.password) | fromJson) -}}
{{- if .Values.externalPostgres.sslMode -}}
{{- $env = append $env (dict "name" "POSTGRES_SSL_MODE" "value" .Values.externalPostgres.sslMode) -}}
{{- end -}}
{{- if .Values.externalPostgres.sslCertPath -}}
{{- $env = append $env (dict "name" "POSTGRES_SSL_CERT_PATH" "value" .Values.externalPostgres.sslCertPath) -}}
{{- end -}}
{{- if .Values.externalPostgres.sslKeyPath -}}
{{- $env = append $env (dict "name" "POSTGRES_SSL_KEY_PATH" "value" .Values.externalPostgres.sslKeyPath) -}}
{{- end -}}
{{- if .Values.externalPostgres.sslCaPath -}}
{{- $env = append $env (dict "name" "POSTGRES_SSL_CA_PATH" "value" .Values.externalPostgres.sslCaPath) -}}
{{- end -}}
{{- end -}}

{{- if .Values.configs.oidc.enabled -}}
{{- $_ := required "configs.oidc.issuerUrl is required when configs.oidc.enabled is true" .Values.configs.oidc.issuerUrl -}}
{{- $_ := required "configs.oidc.clientId is required when configs.oidc.enabled is true" .Values.configs.oidc.clientId -}}
{{- $env = append $env (dict "name" "OIDC_ISSUER_URL" "value" .Values.configs.oidc.issuerUrl) -}}
{{- $env = append $env (dict "name" "OIDC_CLIENT_ID" "value" .Values.configs.oidc.clientId) -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "OIDC_CLIENT_SECRET" "field" "configs.oidc.clientSecret" "value" .Values.configs.oidc.clientSecret) | fromJson) -}}
{{- $env = append $env (dict "name" "OIDC_USER_REFERENCE_CLAIM" "value" .Values.configs.oidc.userReferenceClaim) -}}
{{- $env = append $env (dict "name" "OIDC_USER_DISPLAY_NAME_CLAIM" "value" .Values.configs.oidc.userDisplayNameClaim) -}}
{{- $env = append $env (dict "name" "OIDC_USER_ROLE_CLAIM" "value" .Values.configs.oidc.userRoleClaim) -}}
{{- $env = append $env (dict "name" "OIDC_ADMIN_ROLE_VALUE" "value" .Values.configs.oidc.adminRoleValue) -}}
{{- $env = append $env (dict "name" "OIDC_SCOPES" "value" .Values.configs.oidc.scopes) -}}
{{- if .Values.configs.oidc.allowedEmails -}}
{{- $env = append $env (dict "name" "OIDC_ALLOWED_EMAILS" "value" .Values.configs.oidc.allowedEmails) -}}
{{- end -}}
{{- end -}}

{{- $objectStore := .Values.configs.objectStore | default dict -}}
{{- if $objectStore.provider -}}
{{- if ne $objectStore.provider "s3" -}}
{{- fail "configs.objectStore.provider must be empty or s3" -}}
{{- end -}}
{{- $s3 := $objectStore.s3 | default dict -}}
{{- $_ := required "configs.objectStore.s3.bucket is required when configs.objectStore.provider is s3" $s3.bucket -}}
{{- /* Unset keys are omitted so the app defaults apply. */ -}}
{{- $s3Settings := dict "bucket" $s3.bucket -}}
{{- range $key, $field := dict "region" "region" "endpoint" "endpoint" "presign_ttl_seconds" "presignTtlSeconds" -}}
{{- $value := index $s3 $field -}}
{{- if and (not (kindIs "invalid" $value)) (ne (toString $value) "") -}}
{{- $_ := set $s3Settings $key $value -}}
{{- end -}}
{{- end -}}
{{- if not (kindIs "invalid" $s3.prefix) -}}
{{- $_ := set $s3Settings "prefix" $s3.prefix -}}
{{- end -}}
{{- $env = append $env (dict "name" "OBJECT_STORE_PROVIDER" "value" $objectStore.provider) -}}
{{- $env = append $env (dict "name" "OBJECT_STORE_SETTINGS" "value" ($s3Settings | toJson)) -}}
{{- end -}}

{{- $artifacts := .Values.configs.artifacts | default dict -}}
{{- if $artifacts.enabled -}}
{{- if not $objectStore.provider -}}
{{- fail "configs.objectStore.provider is required when configs.artifacts.enabled is true" -}}
{{- end -}}
{{- $env = append $env (dict "name" "ARTIFACTS_ENABLED" "value" "true") -}}
{{- if $artifacts.tenantAllowlist -}}
{{- $env = append $env (dict "name" "ARTIFACTS_TENANT_ALLOWLIST" "value" ($artifacts.tenantAllowlist | toJson)) -}}
{{- end -}}
{{- /* Unset limits are omitted so the app defaults apply. */ -}}
{{- $artifactsSettings := dict -}}
{{- if not (kindIs "invalid" $artifacts.maxFiles) -}}
{{- $_ := set $artifactsSettings "max_files" $artifacts.maxFiles -}}
{{- end -}}
{{- if not (kindIs "invalid" $artifacts.maxTotalBytes) -}}
{{- $_ := set $artifactsSettings "max_total_bytes" $artifacts.maxTotalBytes -}}
{{- end -}}
{{- if $artifactsSettings -}}
{{- $env = append $env (dict "name" "ARTIFACTS_SETTINGS" "value" ($artifactsSettings | toJson)) -}}
{{- end -}}
{{- end -}}

{{- $env = append $env (dict "name" "NETWORK_POLICY_ENABLED" "value" (.Values.networkPolicy.enabled | toString)) -}}
{{- if .Values.networkPolicy.outbound.allowedHosts -}}
{{- $env = append $env (dict "name" "OUTBOUND_URL_ALLOWED_HOSTS" "value" (.Values.networkPolicy.outbound.allowedHosts | toJson)) -}}
{{- end -}}
{{- if .Values.networkPolicy.outbound.blockedHosts -}}
{{- $env = append $env (dict "name" "OUTBOUND_URL_BLOCKED_HOSTS" "value" (.Values.networkPolicy.outbound.blockedHosts | toJson)) -}}
{{- end -}}

{{- /* Controller -> server auth. The app rejects an empty value when peered. */ -}}
{{- $env = append $env (include "trueforge.env.fromStringOrValueFrom" (dict "name" "TRUEFORGE_API_KEY" "field" "apiKey" "value" .Values.apiKey) | fromJson) -}}

{{- /* Node reads its own bundled CA store unless told otherwise. */ -}}
{{- if eq (include "trueforge.customCA.enabled" .) "true" -}}
{{- $env = append $env (dict "name" "NODE_EXTRA_CA_CERTS" "value" "/etc/ssl/certs/ca-certificates.crt") -}}
{{- end -}}

{{- /* Bundled dev sandbox server: point the app at the subchart's Service.
       The subchart's fullname helper computes the name; it needs the
       subchart's scope (its values live under our tfy-sandbox-server key)
       and is only defined while the dependency is enabled - the same flag
       that gates this block. */ -}}
{{- if (.Values.truefoundry | default dict).devSandboxServerEnabled -}}
{{- $sandbox := index .Values "tfy-sandbox-server" | default dict -}}
{{- $sandboxSvc := $sandbox.service | default dict -}}
{{- $sandboxHost := include "tfy-sandbox-server.fullname" (dict "Values" $sandbox "Chart" (dict "Name" "tfy-sandbox-server") "Release" .Release) -}}
{{- $env = append $env (dict "name" "TRUEFOUNDRY_SANDBOX_ENABLED" "value" "true") -}}
{{- $env = append $env (dict "name" "TRUEFOUNDRY_SANDBOX_PROVIDER" "value" "truefoundry") -}}
{{- $env = append $env (dict "name" "TRUEFOUNDRY_SANDBOX_SERVER_URL" "value" (printf "http://%s:%v" $sandboxHost ($sandboxSvc.port | default 8080))) -}}
{{- $env = append $env (dict "name" "TRUEFOUNDRY_SANDBOX_SETTINGS" "value" (dict "nats_bridge_url" (printf "ws://%s:%v" $sandboxHost ($sandboxSvc.natsBridgePort | default 4444)) | toJson)) -}}
{{- end -}}

{{- /* env map: replace in place when the chart already emits the name, else
       append. Keeps the pod spec free of duplicate env entries. A null value
       drops the override, so a parent chart can hand a key back to the chart
       (Helm keeps null keys in subchart values rather than removing them). */ -}}
{{- $overrides := dict -}}
{{- range $name, $value := (.Values.env | default dict) -}}
{{- if not (kindIs "invalid" $value) -}}
{{- $_ := set $overrides $name $value -}}
{{- end -}}
{{- end -}}
{{- if $overrides -}}
{{- $out := list -}}
{{- $seen := dict -}}
{{- range $item := $env -}}
{{- if hasKey $overrides $item.name -}}
{{- $out = append $out (include "trueforge.env.item" (dict "name" $item.name "value" (index $overrides $item.name)) | fromJson) -}}
{{- else -}}
{{- $out = append $out $item -}}
{{- end -}}
{{- $_ := set $seen $item.name true -}}
{{- end -}}
{{- range $name := (keys $overrides | sortAlpha) -}}
{{- if not (hasKey $seen $name) -}}
{{- $out = append $out (include "trueforge.env.item" (dict "name" $name "value" (index $overrides $name)) | fromJson) -}}
{{- end -}}
{{- end -}}
{{- $env = $out -}}
{{- end -}}

{{- if .Values.mtls.enabled -}}
{{- $_ := required "mtls.secretName is required when mtls.enabled is true" .Values.mtls.secretName -}}
{{- $env = append $env (dict "name" "MTLS_ENABLED" "value" "true") -}}
{{- $env = append $env (dict "name" "MTLS_CERTS_DIR" "value" .Values.mtls.certsDir) -}}
{{- end -}}

{{- toYaml $env -}}
{{- end }}

{{/*
httpGet probe with scheme HTTPS when mtls.enabled (kubelet speaks TLS without a client cert).
Expects dict: probe (values probe object), root (chart root context).
*/}}
{{- define "trueforge.httpProbe" -}}
{{- $probe := deepCopy (index . "probe") -}}
{{- $root := index . "root" -}}
{{- if and $root.Values.mtls.enabled $probe.httpGet -}}
{{- $_ := set $probe.httpGet "scheme" "HTTPS" -}}
{{- end -}}
{{- toYaml $probe -}}
{{- end }}

{{/*
mTLS secret volume when mtls.enabled.
*/}}
{{- define "trueforge.mtlsVolume" -}}
{{- if .Values.mtls.enabled -}}
- name: mtls
  secret:
    secretName: {{ .Values.mtls.secretName | quote }}
{{- end -}}
{{- end }}

{{/*
mTLS secret volumeMount when mtls.enabled.
*/}}
{{- define "trueforge.mtlsVolumeMount" -}}
{{- if .Values.mtls.enabled -}}
- name: mtls
  mountPath: {{ .Values.mtls.certsDir | quote }}
  readOnly: true
{{- end -}}
{{- end }}

{{/*
Scheduling and pull secrets. A parent chart's global.* is the base; the chart's
own value wins. Tolerations append rather than replace.
*/}}
{{- define "trueforge.imagePullSecrets" -}}
{{- if .Values.imagePullSecrets -}}
{{- toYaml .Values.imagePullSecrets -}}
{{- else if .Values.global.imagePullSecrets -}}
{{- toYaml .Values.global.imagePullSecrets -}}
{{- else if .Values.global.truefoundryImagePullConfigJSON -}}
- name: truefoundry-image-pull-secret
{{- end -}}
{{- end }}

{{- define "trueforge.nodeSelector" -}}
{{- $merged := mergeOverwrite (deepCopy (.Values.global.nodeSelector | default dict)) (deepCopy .Values.nodeSelector) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{- define "trueforge.affinity" -}}
{{- $merged := mergeOverwrite (deepCopy (.Values.global.affinity | default dict)) (deepCopy .Values.affinity) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{- define "trueforge.tolerations" -}}
{{- $merged := concat (.Values.global.tolerations | default list) (.Values.tolerations | default list) -}}
{{- with $merged }}
{{- toYaml . }}
{{- end }}
{{- end }}

{{/*
Custom CA. Honours global.customCA whether set on this chart (standalone) or
inherited from a parent chart. Two modes: mount an operator-supplied full
bundle straight over /etc/ssl/certs, or merge a CA into the system bundle with
an initContainer. The chart renders its own ConfigMap when given a certificate,
so it does not depend on one the parent may or may not have created.
*/}}
{{- define "trueforge.customCA" -}}
{{- .Values.global.customCA | default dict | toYaml -}}
{{- end }}

{{- define "trueforge.customCA.enabled" -}}
{{- $ca := include "trueforge.customCA" . | fromYaml -}}
{{- if $ca.enabled -}}true{{- end -}}
{{- end }}

{{- define "trueforge.customCA.validate" -}}
{{- $ca := include "trueforge.customCA" . | fromYaml -}}
{{- if $ca.enabled -}}
{{- $existing := ($ca.existingConfigMap | default dict).name -}}
{{- if and (not $ca.certificate) (not $existing) -}}
{{- fail "global.customCA.enabled is true but neither global.customCA.certificate nor global.customCA.existingConfigMap.name is set. Provide one of them." -}}
{{- end -}}
{{- end -}}
{{- end }}

{{- define "trueforge.customCA.useDirectMount" -}}
{{- $ca := include "trueforge.customCA" . | fromYaml -}}
{{- $existing := $ca.existingConfigMap | default dict -}}
{{- if and $existing.name $existing.overrideCAList -}}true{{- end -}}
{{- end }}

{{- define "trueforge.customCA.configMapName" -}}
{{- include "trueforge.customCA.validate" . -}}
{{- $ca := include "trueforge.customCA" . | fromYaml -}}
{{- $existing := ($ca.existingConfigMap | default dict).name -}}
{{- if $existing -}}
{{- $existing -}}
{{- else -}}
{{- printf "%s-custom-ca" (include "trueforge.fullname" .) -}}
{{- end -}}
{{- end }}

{{- define "trueforge.customCA.initContainer" -}}
{{- if eq (include "trueforge.customCA.enabled" .) "true" }}
{{- if ne (include "trueforge.customCA.useDirectMount" .) "true" }}
{{- $ca := include "trueforge.customCA" . | fromYaml }}
{{- $image := $ca.image | default dict }}
- name: configure-custom-ca
  image: "{{ $image.registry | default "tfy.jfrog.io" }}/{{ $image.repository }}:{{ $image.tag }}"
  imagePullPolicy: {{ .Values.image.pullPolicy }}
  {{- with $ca.securityContext }}
  securityContext:
    {{- toYaml . | nindent 4 }}
  {{- end }}
  command: ["sh", "-c"]
  args:
    - |
      set -e
      cat /etc/ssl/certs/ca-certificates.crt /custom-ca/ca-certificates.crt > /ssl-certs/ca-certificates.crt
  {{- with $ca.env }}
  env:
    {{- range $key, $val := . }}
    - name: {{ $key }}
      value: {{ $val | quote }}
    {{- end }}
  {{- end }}
  volumeMounts:
    - name: custom-ca
      mountPath: /custom-ca
      readOnly: true
    - name: ssl-certs
      mountPath: /ssl-certs
{{- end }}
{{- end }}
{{- end }}

{{- define "trueforge.customCA.volumes" -}}
{{- if eq (include "trueforge.customCA.enabled" .) "true" }}
{{- $ca := include "trueforge.customCA" . | fromYaml }}
- name: custom-ca
  configMap:
    name: {{ include "trueforge.customCA.configMapName" . }}
{{- if ne (include "trueforge.customCA.useDirectMount" .) "true" }}
- name: ssl-certs
  emptyDir:
    sizeLimit: {{ (($ca.emptyDir | default dict).sslCerts | default dict).sizeLimit | default "10Mi" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "trueforge.customCA.volumeMounts" -}}
{{- if eq (include "trueforge.customCA.enabled" .) "true" }}
{{- if eq (include "trueforge.customCA.useDirectMount" .) "true" }}
- name: custom-ca
  mountPath: /etc/ssl/certs
  readOnly: true
{{- else }}
- name: ssl-certs
  mountPath: /etc/ssl/certs
  readOnly: true
{{- end }}
{{- end }}
{{- end }}
