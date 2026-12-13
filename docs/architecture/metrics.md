# Application metrics (Prometheus + Grafana)

Logs ([logging.md](logging.md)) explain **one** request. Metrics answer
"how is the system doing **overall**, right now and over time?": how many
orders per minute, how slow webhooks are, how often things fail, and whether
the queues are backing up.

## Metric types

| Type | Behaviour | Used here for |
|---|---|---|
| **Counter** | Only goes up (resets to 0 on restart; Prometheus handles resets) | Orders, HTTP requests, GraphQL operations |
| **Gauge** | A current value that can go up or down | SQS queue depth |
| **Histogram** | Counts observations into buckets, plus `_sum` and `_count` | Webhook processing time, HTTP request time |

The app never computes rates or percentiles itself. It counts and observes;
PromQL turns that into rates (`rate(...)`) and percentiles
(`histogram_quantile(...)`).

## Who counts, who stores, who draws

```
Grafana ──query──▶ Prometheus ──scrape every 5 s──▶ api:3000/metrics              (shiphub-api)
  :3002              :9090                     ├──▶ shiphub-worker:9464/metrics  (shiphub-worker)
                                               ├──▶ tracking-api:3001/metrics    (shiphub-tracking)
                                               └──▶ tracking-worker:9464/metrics (shiphub-tracking-worker)
```

- **The services count.** [shiphub-api/lib/metrics.js](../../shiphub-api/lib/metrics.js) and [shiphub-tracking/src/lib/metrics.js](../../shiphub-tracking/src/lib/metrics.js) use `prom-client` and serve the Prometheus text format.
- **Workers count too.** Webhook processing happens in the workers, which have no web server, so each one serves `/metrics` on its own port (`METRICS_PORT`, default `9464`). That port is only reachable on the Docker network.
- **Prometheus stores.** [monitoring/prometheus/prometheus.yml](../../monitoring/prometheus/prometheus.yml) scrapes all four processes every 5 s and keeps 7 days of data.
- **Grafana draws.** The data source and the *ShipHub overview* dashboard are provisioned from [monitoring/grafana/](../../monitoring/grafana/).

Every series has a `service` label (`shiphub-api`, `shiphub-worker`,
`shiphub-tracking`, `shiphub-tracking-worker`), the same name the logs use.
Prometheus also adds `job` and `instance`.

## The four key metrics

### 1. Order creation rate: `shiphub_orders_created_total`

| | |
|---|---|
| Type | Counter |
| Labels | `outcome`: `created`, `replayed`, `rejected`, `failed` |
| Where | `createOrder` GraphQL resolver (shiphub-api), after the admin check |
| Tells you | Business throughput, and whether order attempts are failing |

- `created`: a new order was saved.
- `replayed`: the same idempotency key was sent again and the existing order was returned. Many of these means clients are retrying.
- `rejected`: the caller's fault (validation error, idempotency conflict, any 4xx).
- `failed`: our fault (database down, unexpected error).

```promql
sum(rate(shiphub_orders_created_total{outcome="created"}[5m])) * 60        # orders per minute
sum by (outcome) (rate(shiphub_orders_created_total[5m]))                  # by outcome
```

### 2. Webhook processing latency: `shiphub_webhook_processing_duration_seconds`

| | |
|---|---|
| Type | Histogram, buckets 5 ms to 10 s |
| Labels | `carrier`: `MOCK_EXPRESS`, `SWIFT_POST`, `unknown`; `outcome`: `success`, `duplicate`, `failure` |
| Where | Both workers, timed around handling one SQS message (parse, database writes, acknowledge) |
| Tells you | How long a carrier status update takes once a worker picks it up. `service` shows which stage: `shiphub-worker` updates the shipment, `shiphub-tracking-worker` stores tracking history. |

The `_count` series doubles as a counter of processed webhooks.

```promql
histogram_quantile(0.95, sum by (le, service) (rate(shiphub_webhook_processing_duration_seconds_bucket[5m])))
sum by (service, outcome) (rate(shiphub_webhook_processing_duration_seconds_count[5m]))
```

This does **not** include time spent waiting in the queue. Queue depth (metric 4) shows that.

### 3. Error rate

Error rate is a ratio of two counters, not a metric of its own. Three places can fail, so there are three ratios:

| Metric | Type | Labels |
|---|---|---|
| `shiphub_http_requests_total` | Counter | `method`, `route`, `status_class` (`2xx`…`5xx`) |
| `shiphub_graphql_operations_total` | Counter | `operation_type` (`query`, `mutation`, `subscription`, `unknown`), `outcome` (`success`, `error`) |
| `shiphub_webhook_processing_duration_seconds_count` | (from the histogram) | `outcome="failure"` |

A GraphQL error is still returned with **HTTP 200**, so the HTTP status
alone misses most API errors. That is why GraphQL operations are counted
separately.

```promql
# HTTP: server errors / all responses, per service
sum by (service) (rate(shiphub_http_requests_total{status_class="5xx"}[5m]))
  / sum by (service) (rate(shiphub_http_requests_total[5m]))

# GraphQL: operations that returned errors / all operations
sum(rate(shiphub_graphql_operations_total{outcome="error"}[5m]))
  / sum(rate(shiphub_graphql_operations_total[5m]))

# Webhooks: failed messages / all messages, per worker
sum by (service) (rate(shiphub_webhook_processing_duration_seconds_count{outcome="failure"}[5m]))
  / sum by (service) (rate(shiphub_webhook_processing_duration_seconds_count[5m]))
```

There is also `shiphub_http_request_duration_seconds` (Histogram, same labels as the HTTP counter) for latency by route.

### 4. SQS queue depth: `shiphub_sqs_queue_depth`

| | |
|---|---|
| Type | Gauge |
| Labels | `queue`: `shipment-webhook`, `tracking`; `state`: `visible`, `in_flight`, `delayed` |
| Where | Each worker reports the queue it consumes. The value is read from SQS (`GetQueueAttributes`) each time Prometheus scrapes, with a 2 s timeout. |
| Tells you | Whether workers keep up. `visible` should stay near 0. A steady rise means messages arrive faster than they are processed. `in_flight` is being worked on now or waiting for a retry. |

```promql
sum by (queue, state) (shiphub_sqs_queue_depth)
```

If SQS can't be read (no IAM permission, network), the series disappears
(Grafana shows *No data*) rather than repeating an old number. The worker
logs `metrics.queue_depth.failed` once, and `metrics.queue_depth.recovered`
when it works again. The IAM user needs `sqs:GetQueueAttributes` on both
queues.

### Cache metrics

| Metric | Type | Labels |
| :--- | :--- | :--- |
| `shiphub_cache_requests_total` | Counter | `cache` (`rates`, `tracking`), `result` (`hit`, `miss`, `error`) |
| `shiphub_cache_invalidated_keys_total` | Counter | `cache`, `reason` |

Hit ratio query and details: [caching.md](caching.md). SLIs built on these
metrics: [alerting.md](alerting.md).

### Default process metrics

`prom-client` also exports `process_*` and `nodejs_*` metrics: CPU, memory, event loop lag, GC and active handles.

## Labels: keep them low-cardinality

Prometheus stores one time series per unique combination of label values.
Unbounded label values (IDs, raw URLs, free text) create a new series for
every request and eventually exhaust Prometheus's memory.

**Allowed:** values from a small, fixed list that the code controls.

- `route` is the Express route **pattern** (`/webhooks/:carrier`, `/graphql`), never the URL. Requests that match no route (404s, scanners) all share `route="unmatched"`.
- `carrier` comes from a fixed list. Any other value in a payload becomes `unknown`, so a bad message can't create new series.
- `method` is one of the standard HTTP methods, otherwise `OTHER`.
- `operation_type` is the GraphQL operation kind. It is never the client-chosen operation name.

**Never used as labels:** order, shipment, item, event, user or seller IDs,
correlation IDs, emails, URLs with IDs or query strings, error messages. Those
belong in the logs. To get from a spike on a graph to the requests behind it,
use the time window and `event` name to search the logs, then follow a
`correlationId`.

## Running it locally

```bash
docker compose up -d --build -V      # -V: fresh node_modules volumes, so prom-client is installed
```

| What | Where |
|---|---|
| API metrics | `curl -s localhost:3000/metrics \| grep shiphub_` |
| Tracking API metrics | `docker compose exec tracking-api wget -qO- http://127.0.0.1:3001/metrics \| grep shiphub_` (port 3001 is not published) |
| Prometheus | http://localhost:9090. Status → Targets should show all four `shiphub-*` jobs **UP**. |
| Grafana | http://localhost:3002, user `admin`, password `admin` (or `GRAFANA_ADMIN_PASSWORD`). The home dashboard is **ShipHub overview**. |

Prometheus and Grafana are published on `127.0.0.1` only.

The dashboard panels are: scrape targets up, order creation rate, webhook
processing latency (p50/p95/p99), error rate, SQS queue depth, HTTP request
rate by route and HTTP p95 by route. Order and webhook panels fill in once
orders are created and a label is bought (the mock carrier then sends status
webhooks).

## Security

`/metrics` contains no IDs or personal data, only counts and timings. It is
still operational information, so in production it should not be public.
Keep it on the private network (only the Prometheus or CloudWatch agent can
reach it), or block `/metrics` at the load balancer. Locally, the worker
metrics ports are not published, and Prometheus and Grafana bind to
`127.0.0.1`.
