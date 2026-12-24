# Collector sidecar (Day 42)

Every service task (api, api-worker, tracking-api, tracking-worker, carrier,
carrier-worker) runs a second container, `otel-collector`, next to the app.

```
app ──OTLP/HTTP 127.0.0.1:4318──▶ collector ──▶ X-Ray          (traces)
app ◀──scrape localhost:<port>/metrics── collector ──▶ CloudWatch (EMF, namespace ShipHub)
                                          └── its own logs ──▶ /shiphub/otel-collector
```

| What | Where |
|---|---|
| Config | `collector.yaml` (one file; each task sets `SHIPHUB_SERVICE` and `SHIPHUB_METRICS_TARGET`) |
| Image | `Dockerfile`: ADOT `v0.52.0`, pinned by digest, plus the config. `deploy.sh build` pushes it as `shiphub-otel-collector:<commit SHA>` |
| Permissions | `shiphub-telemetry` on the **task** roles (`deploy/iam/README.md`) |
| Metric list and cost | `deploy/cloudwatch-metrics.md` |
| Dashboard, service alarms, healthy-task Lambda | `infra/observability.yml` (stack `shiphub-observability`: `Dashboard`, `Alarm*`, `HealthyTasks*`); queue alarms and the topic in `infra/cloudwatch/alarms.yml`; what to do: `docs/RUNBOOK.md` |

## Rules (checked by `npm run deploy:check`)

- `"essential": false` and the app does not `dependsOn` it: **a broken
  collector loses telemetry, never orders.** The OTel SDK drops spans it
  cannot send.
- The image comes from our ECR, tagged with the commit SHA. Its base is pinned
  by version and digest.
- At most 128 MiB (`memory_limiter` at 100 MiB). It publishes no ports, and
  its receivers listen on `127.0.0.1` only.
- The app sends to `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`. Only
  the endpoint changed; the instrumentation is the same code as locally
  (Jaeger).

## Finding one request

- **X-Ray:** Traces → query `annotation.shiphub_correlation_id = "<id>"`.
  The collector copies the span attribute `shiphub.correlation_id` to
  `shiphub_correlation_id` and indexes that (`indexed_attributes`): X-Ray
  filters only accept letters, digits and underscores in an annotation key,
  so the dotted name would be stored but never found.
- **Which service sent a segment:** a worker's root segment is named after its
  operation (`webhook.deliver`, `shiphub-queue process`), not the service. The
  service is in the segment's `metadata.default["otel.resource.service.name"]`.
- **Logs Insights:** `filter correlationId = "<id>"` over the six
  `/shiphub/<service>` groups.

## Locally

Unchanged: the services send traces to Jaeger (`docker-compose.yml`) and
Prometheus scrapes `/metrics` (`monitoring/prometheus/prometheus.yml`). To try
the AWS config next to a running container:

```sh
docker build -t shiphub-otel-collector:local deploy/otel
docker run --rm --read-only --network container:$(docker compose ps -q shiphub-carrier) \
  -e SHIPHUB_SERVICE=shiphub-carrier -e SHIPHUB_METRICS_TARGET=localhost:4000 \
  -e AWS_REGION=ap-southeast-2 shiphub-otel-collector:local
```

Without AWS credentials it scrapes, then logs `get credentials: ... context
deadline exceeded` on every send. That is the "no permission" case: data is
lost and nothing else happens.
