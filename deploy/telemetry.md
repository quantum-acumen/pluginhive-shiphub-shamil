# Telemetry routing in AWS

How logs, metrics and traces leave the ECS tasks and where they land. On a
laptop the same signals go to `docker compose logs`, Prometheus/Grafana and
Jaeger. None of these three run in AWS.

| Signal | Laptop | AWS | Status |
|---|---|---|---|
| Logs | `docker compose logs` | CloudWatch Logs, one log group per container | **Decided** |
| AWS infrastructure metrics | none | CloudWatch metrics from ECS, ALB, SQS, RDS (free) | **Decided** |
| Application metrics (`/metrics`, prom-client) | Prometheus scrape → Grafana | not collected at first | **OPEN: D5** |
| Traces (OpenTelemetry) | OTLP → Jaeger | turned off (`OTEL_SDK_DISABLED=true`) | **OPEN: D5** |
| Alarms | Prometheus alert rules | CloudWatch alarms → SNS e-mail | **OPEN: D11** |

## 1. Logs → CloudWatch Logs (decided)

Every task definition uses the `awslogs` driver:

```json
"logConfiguration": {
  "logDriver": "awslogs",
  "options": {
    "awslogs-group": "/shiphub/api",
    "awslogs-region": "${AWS_REGION}",
    "awslogs-stream-prefix": "api",
    "mode": "non-blocking",
    "max-buffer-size": "4m"
  }
}
```

| Log group | Container | Retention |
|---|---|---|
| `/shiphub/api` | api | 14 days |
| `/shiphub/api-worker` | api-worker | 14 days |
| `/shiphub/api-migrate` | api-migrate | 30 days (rare, useful when a migration is questioned later) |
| `/shiphub/tracking-api` | tracking-api | 14 days |
| `/shiphub/tracking-worker` | tracking-worker | 14 days |
| `/shiphub/tracking-migrate` | tracking-migrate | 30 days |
| `/shiphub/carrier` | carrier | 14 days |
| `/shiphub/carrier-worker` | carrier-worker | 14 days |
| `/shiphub/carrier-migrate` | carrier-migrate | 30 days |

How the log groups are set up:

- **Created on Day 41, before the first deployment**, each with its retention
  (`aws logs create-log-group` + `put-retention-policy`). They are not created
  by the driver (`awslogs-create-group` is left out, so it stays off: ECS rejects `"false"`), so the execution role needs no
  `logs:CreateLogGroup`, and nothing is ever created with "never expire".
- **Stream name** is `<prefix>/<container>/<task id>`, so one task's logs are
  easy to find from the ECS console.
- **`mode: non-blocking`** means that if CloudWatch is slow, the app drops log
  lines from a 4 MB buffer instead of freezing on `stdout`. Availability wins
  over a complete log.
- **Logs are already JSON** (`core/observability/logger.js` in the API,
  `lib/logger.js` in the Tracking Service) with `correlationId`, `event` and
  `service`, so CloudWatch Logs Insights can query fields directly:

```
fields @timestamp, service, event, correlationId, message
| filter correlationId = "<id from the x-correlation-id header>"
| sort @timestamp asc
```

```
fields @timestamp, service, event, message
| filter level = "error"
| stats count() by event
| sort count() desc
```

Cost: about $0.57 per GB ingested plus storage. The ADR estimates about 2 GB a
month. `LOG_LEVEL=info` in production keeps the volume down.

## 2. Metrics AWS gives us for free

These need no code and no agent. ECS publishes CPU and memory per service; the
others come from the managed services.

| Source | Metrics we will use | Why |
|---|---|---|
| ECS (per service) | `CPUUtilization`, `MemoryUtilization`, `RunningTaskCount` | Sizing (0.25 vCPU is small), crash loops, out-of-memory kills |
| ECS service events / EventBridge | deployment started, rolled back, task stopped (with reason) | Did the circuit breaker roll us back, and why |
| ALB / target group | `RequestCount`, `HTTPCode_Target_5XX_Count`, `HTTPCode_ELB_5XX_Count`, `TargetResponseTime` (p50/p95/p99), `HealthyHostCount`, `UnHealthyHostCount` | Availability and latency SLIs seen from outside the API |
| SQS (each queue and its DLQ) | `ApproximateNumberOfMessagesVisible`, `ApproximateAgeOfOldestMessage`, `NumberOfMessagesSent` | Worker keeping up; anything in a DLQ |
| RDS | `CPUUtilization`, `DatabaseConnections`, `FreeStorageSpace`, `FreeableMemory`, `ReadLatency`/`WriteLatency` | Database health, storage running out |

Not free, and so not turned on: **Container Insights** (per-task metrics and
performance logs, charged as custom metrics plus log ingestion). Turn it on
only if per-task detail is needed (decision D5).

## 3. Application metrics (OPEN: D5)

All three services and both workers already expose Prometheus metrics with
`prom-client` (`/metrics` on the HTTP port, `:9464/metrics` on the workers).
In AWS these are **not collected** until D5 is decided. The workers' `:9464`
endpoint is used only by the container health check.

- **Safety now:** the ALB must **not** forward `/metrics` to the API (listener
  rule: `/metrics*` → fixed 404). Otherwise our internals are public.
- **Options for D5:**
  1. **ADOT collector sidecar** (AWS Distro for OpenTelemetry) scrapes
     `localhost:<port>/metrics` and sends the metrics to CloudWatch as EMF.
     No new service; the cost is CloudWatch custom metrics, about $0.30 per
     metric per month, so the label sets must be filtered.
  2. ADOT sidecar → **Amazon Managed Service for Prometheus**, with Grafana
     reading it. The dashboards from `monitoring/` work unchanged; billed by
     samples ingested.
  3. Grafana Cloud free tier through `remote_write` (a SaaS outside AWS).
- **Recommendation:** option 1 for the four SLI series only (HTTP request
  count and latency, webhook processing outcome, queue depth). Reconsider
  option 2 when someone wants the Grafana dashboards back.

## 4. Traces (OPEN: D5)

The services are instrumented with OpenTelemetry (`src/instrumentation.js`) and
export OTLP over HTTP. In AWS, `OTEL_SDK_DISABLED=true` until D5.

- **Recommendation:** the same ADOT sidecar receives OTLP on
  `localhost:4318` and exports to **AWS X-Ray**. Turning it on later is then a
  change to the task definition only: add the sidecar, set
  `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`, remove
  `OTEL_SDK_DISABLED`, and add `xray:PutTraceSegments`/`PutTelemetryRecords`
  to the task roles. Sample 10% to keep within the free tier.
- **Cost of the sidecar:** about 0.25 vCPU / 256 MB per task, so the task sizes
  go up (+≈ $10 a month across 6 services).

## 5. Alarms (OPEN: D11, recommended set)

CloudWatch alarms that send to an SNS topic, with e-mail to the owner:

| Alarm | Condition |
|---|---|
| API 5xx | `HTTPCode_Target_5XX_Count` > 5 for 5 minutes |
| API unhealthy | `UnHealthyHostCount` ≥ 1 for 3 minutes |
| API slow | `TargetResponseTime` p95 > 1 s for 10 minutes |
| Queue backing up | `ApproximateAgeOfOldestMessage` > 300 s on either queue |
| Dead letters | `ApproximateNumberOfMessagesVisible` > 0 on either DLQ |
| Deployment rolled back | EventBridge rule on ECS `SERVICE_DEPLOYMENT_FAILED` |
| Database disk | RDS `FreeStorageSpace` < 2 GB |
