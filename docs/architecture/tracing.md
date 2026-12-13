# Distributed tracing (OpenTelemetry + Jaeger)

Logs ([logging.md](logging.md)) say *what happened*. Metrics
([metrics.md](metrics.md)) say *how the system is doing overall*. Traces show
**where the time went in one request**, across every service and queue it
passed through.

## Traces, spans and context propagation

- A **span** is one timed piece of work: an HTTP request, a SQL query, an SQS
  send, the processing of one message. It has a name, a start and end time,
  attributes (`messaging.message.id`, `db.statement`, ...), a status (OK or
  ERROR) and a **parent**.
- A **trace** is the tree of spans that one request produced, in every
  service it reached. It is identified by a 32-hex-character **trace ID**.
  Each span has its own 16-hex-character **span ID**.
- **Context propagation** is how the trace continues in the next service: the
  caller sends its trace ID and span ID along with the request, and the
  receiver starts its spans as children of the caller's span. ShipHub uses
  the W3C format, a single `traceparent` value:

  ```
  traceparent: 00-db4995504776365d6c569de04716e6d8-87f4a2bbafcdf762-01
               ^^ ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ ^^^^^^^^^^^^^^^^ ^^
          version          trace ID                parent span ID  sampled
  ```

  Over HTTP it travels as a header. Over SQS it travels as a **message
  attribute** (see below).

### How this relates to the correlation ID

The correlation ID (Day 29, [logging.md](logging.md#correlation-id)) and the
trace ID solve the same problem, "which lines belong to this request?", in
different ways. ShipHub keeps both.

| | Correlation ID | Trace ID |
|---|---|---|
| Made by | Our code (`correlation-context.js`) | OpenTelemetry |
| Carried in | `x-correlation-id` header, `correlationId` field in the SQS message body | `traceparent` header, `traceparent` SQS message attribute |
| Gives you | All log lines of one request | All log lines **and** a timed tree of every step, including SQL, Redis, Mongo and AWS calls that never log anything |
| Parent/child structure | No, it is one flat ID | Yes, every span knows its parent |
| Works with tracing turned off | Yes | No |
| Callers may set it | Yes (validated) | Yes (standard header) |

Every log line written while a span is active carries **both**, so you can go
from either one to the other.

## How it is wired

```
                          traceparent (HTTP header)
mock carrier ──────────────────────────────────────▶ shiphub-api ──POST──▶ carrier API
                                                         │
                          traceparent (SQS message attribute, added by the AWS SDK instrumentation)
                                ┌────────────────────────┴───────────────────────┐
                                ▼                                                ▼
                    shiphub-queue (SQS)                          tracking-result-queue (SQS)
                                │                                                │
                    shiphub-worker  "… process" span              shiphub-tracking-worker  "… process" span
                    (lib/tracing.js runInMessageSpan)              (src/lib/tracing.js runInMessageSpan)
                                │ traceparent (HTTP header)
                                ▼
                    shiphub-api  POST /internal/events/item-updated

All spans ──OTLP/HTTP──▶ jaeger:4318 ──▶ Jaeger UI http://127.0.0.1:16686
```

| Piece | File |
|---|---|
| SDK setup, loaded before the app with `node --import` | [shiphub-api/instrumentation.js](../../shiphub-api/instrumentation.js), [shiphub-tracking/src/instrumentation.js](../../shiphub-tracking/src/instrumentation.js) |
| Helpers: trace IDs for the logger, SQS "process" span, suppressing noisy spans | [shiphub-api/lib/tracing.js](../../shiphub-api/lib/tracing.js), [shiphub-tracking/src/lib/tracing.js](../../shiphub-tracking/src/lib/tracing.js) |
| Consumers that continue the trace | [shiphub-api/workers/tracking-result.worker.js](../../shiphub-api/workers/tracking-result.worker.js), [shiphub-tracking/src/consumers/tracking-event.consumer.js](../../shiphub-tracking/src/consumers/tracking-event.consumer.js) |
| `traceId` / `spanId` on log lines | both `logger.js` files |
| Jaeger and `OTEL_EXPORTER_OTLP_ENDPOINT` | [docker-compose.yml](../../docker-compose.yml) |

The two copies of each file are the same apart from paths and default
service names. Change them together.

### What is traced automatically

`@opentelemetry/auto-instrumentations-node` patches the libraries, so no
business code had to change to get these spans:

- incoming and outgoing HTTP (Express routes, `fetch` to carriers and to the internal API)
- Postgres (`pg`), MongoDB (`mongodb` / `mongoose`), Redis (`ioredis`)
- AWS SDK v3 calls (SQS, S3)

### Propagation across SQS

1. **Sending.** When `shiphub-api` calls `SendMessage`, the AWS SDK
   instrumentation creates a `<queue> send` span and writes the current
   `traceparent` into the message's `MessageAttributes`. Nothing in
   `queues/shipment-webhook.queue.js` had to change for this.
2. **Receiving.** Both workers already ask SQS for `MessageAttributeNames: ['All']`,
   so `traceparent` comes back with the message.
3. **Processing.** For each message, the worker calls `runInMessageSpan`,
   which reads `traceparent` from the attributes and starts a
   `<queue> process` span **as a child of the send span**. Everything the
   worker does for that message (SQL, Mongo, the internal HTTP call, the SQS
   delete) is a child of that span, so the whole flow is **one trace**.

The AWS instrumentation would only *link* the receive span to the sender,
which Jaeger shows as a separate trace. The explicit parent in step 3 is what
joins the two services into one trace.

If a message has no `traceparent` (for example, it was sent before tracing
was turned on), the worker starts a new trace for it. The correlation ID in
the message body still links its log lines.

### What is not traced, on purpose

| Skipped | Why |
|---|---|
| SQS long polls (`ReceiveMessage`) and queue-depth reads | They run all the time, mostly return nothing, and would each start an empty trace. They run inside `withoutTracing()`. |
| `GET /metrics`, `GET /health` | Prometheus and Docker call them every few seconds. |
| `fs`, `dns`, `net` | One span per file read or socket. Too much noise for this app. |

## Cache spans

Every Redis cache lookup is a child span `cache get rates` or
`cache get tracking` with `cache.hit` = `true`/`false` (and `cache.error` when
Redis failed). A cached rate quote therefore shows `cache.hit=true` and no
carrier HTTP span for that carrier. Details: [caching.md](caching.md).

## Running the trace viewer

Jaeger starts with the rest of the stack:

```bash
docker compose up -d --build
```

Then open **http://127.0.0.1:16686**.

- Jaeger receives spans over OTLP/HTTP on `jaeger:4318`, which is only
  reachable on the Docker network. The UI is published on 127.0.0.1 only.
- Every Node process sends to it because `OTEL_EXPORTER_OTLP_ENDPOINT` is set in
  the shared `x-api-env` block of `docker-compose.yml`.
- Jaeger keeps traces **in memory**. They are gone when the container restarts.
- To turn tracing off, set `OTEL_SDK_DISABLED=true` or remove
  `OTEL_EXPORTER_OTLP_ENDPOINT`. With no endpoint, `instrumentation.js` does
  nothing, which is why unit tests and `node server.js` outside Docker need no
  changes.

Service names in Jaeger match the `service` field in the logs:
`shiphub-api`, `shiphub-worker`, `shiphub-tracking`, `shiphub-tracking-worker`.

## Finding a trace

**From a log line (most common).** Copy the `traceId` field from any log line,
paste it into the search box at the top of the Jaeger UI, and press Enter.

```bash
docker compose logs --no-log-prefix api | grep '"event":"shipment.booked"' | tail -1
# {..."event":"shipment.booked","correlationId":"71516929-0832-…","traceId":"db4995504776365d6c569de04716e6d8","spanId":"87f4a2bbafcdf762",...}
```

**From a correlation ID.** If you only have a correlation ID (for example,
from the `x-correlation-id` response header), either:

- grep the logs for it and take the `traceId` from any line, or
- in Jaeger *Search*, pick service `shiphub-tracking-worker` (or
  `shiphub-worker`) and set *Tags* to `shiphub.correlation_id=<id>`. The
  `process` spans carry the correlation ID, shipment ID, event ID and carrier
  code as `shiphub.*` attributes.

**By browsing.** In *Search*, pick service `shiphub-api` and an operation
such as `POST /graphql` or `POST /webhooks/carriers`, then *Find Traces*.
A trace that reached the workers lists 3 services next to its name.

**Going the other way (trace → logs).** Every span shows its span ID. To see
the log lines of a trace:

```bash
docker compose logs --no-log-prefix api shiphub-worker tracking-worker | grep db4995504776365d6c569de04716e6d8
```

## Example: one booking, across both services

Trace `db4995504776365d6c569de04716e6d8`, recorded locally with
`npm run test:e2e` (seller buys a shipping label, `POST /graphql`
`purchaseShippingLabel`). Times are milliseconds from the start of the
trace; SQL, middleware and connection spans are folded into one line each.

```
start   took   span                                              service
    0   1370   POST /graphql                                     shiphub-api
    6    ~95     12 SQL queries: load quote, create shipment      shiphub-api
  117    152     POST (book with carrier)                         shiphub-api
  271     12     4 SQL queries: mark BOOKED + cache invalidate    shiphub-api
  297   1067     shiphub-queue send                               shiphub-api
 1382    666       shiphub-queue process                          shiphub-worker
 1438     44         5 SQL queries: shipment status               shiphub-worker
 1532    ~250        Mongo: find / save / update order            shiphub-worker
 1782     32         POST /internal/events/item-updated           shiphub-worker → shiphub-api
 1821    224         SQS.DeleteMessage                            shiphub-worker
  298   1069     tracking-result-queue send                       shiphub-api
 1387    372       tracking-result-queue process                  shiphub-tracking-worker
 1439     87         4 SQL queries: store event, update summary   shiphub-tracking-worker
 1533    225         SQS.DeleteMessage                            shiphub-tracking-worker
```

The same request in the logs. Every line has the same `correlationId` and
`traceId`, and a different `spanId` per step:

```
service                  event                          traceId   spanId            durationMs
shiphub-api              carrier.request                db499550  87f4a2bbafcdf762  157
shiphub-api              shipment.booked                db499550  87f4a2bbafcdf762
shiphub-api              tracking.event.published       db499550  87f4a2bbafcdf762
shiphub-api              http.request                   db499550  c1edcdfab2f6a1d7  1368
shiphub-worker           shipment.webhook.acknowledged  db499550  cc98abbeaec6b2bc  674
shiphub-tracking-worker  tracking.event.stored          db499550  11a3a753113f8eb5
shiphub-tracking-worker  tracking.event.processed       db499550  11a3a753113f8eb5  380
```

### Where the time goes

The seller waited **1370 ms**:

| Step | Time | Share |
|---|---|---|
| Publishing the event to the two SQS queues (sent in parallel) | ~1070 ms | **78 %** |
| Booking call to the carrier | 152 ms | 11 % |
| Postgres (quote, shipment, status, ~16 queries) | ~110 ms | 8 % |
| Everything else (GraphQL, auth, cache) | ~40 ms | 3 % |

- **SQS is the bottleneck, not our code.** Each `SendMessage` is an HTTPS
  round trip from the local machine to AWS `ap-southeast-2`. A carrier
  webhook traced a few seconds later (`POST /webhooks/carriers`, 810 ms) spent
  ~770–800 ms in the same two sends, so this is network latency to AWS, not a
  cold start. Deployed in the same region, these calls are usually tens of
  milliseconds.
- **The two sends already run in parallel** (`Promise.all` in
  `publishShipmentWebhook`); the trace shows them starting 1 ms apart. Sending
  them one after the other would roughly double this step.
- **The workers are off the request path.** They start ~15 ms after the send
  returns and finish about 0.7 s later, after the seller has their response.
  Inside the workers, the largest single cost is again AWS: `DeleteMessage`
  takes ~225 ms in each worker. In the order worker, the Mongo order update
  (~250 ms) comes next.
- **If this needed to be faster for the seller**, the options are: run closer
  to the AWS region, or publish the event after responding (an outbox table
  and a background publisher) so that SQS latency leaves the request path.
  The trace makes that trade-off measurable instead of a guess.

## Configuration

Standard OpenTelemetry environment variables, read by the SDK:

| Variable | Set in | Meaning |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `docker-compose.yml` (`http://jaeger:4318`) | Where spans are sent. Unset means tracing is off. |
| `OTEL_SERVICE_NAME` | not set; derived | Defaults to `SERVICE_NAME`, then to the same names the logger uses |
| `OTEL_SDK_DISABLED` | not set | `true` turns tracing off |
| `OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG` | not set | Default records every trace. In production, something like `parentbased_traceidratio` with `0.1` keeps 10 %. |

## Troubleshooting

| Symptom | Check |
|---|---|
| Service missing from Jaeger's service list | Is the process started through the npm script (which adds `--import ./instrumentation.js`)? Is `OTEL_EXPORTER_OTLP_ENDPOINT` set in that container? |
| Log lines have `correlationId` but no `traceId` | Tracing is off for that process, or the line was written outside any span (startup and shutdown lines). |
| The worker's spans are in a separate trace | The message had no `traceparent` attribute. It was sent before tracing was on, or by a sender without the AWS SDK instrumentation. SQS allows at most 10 message attributes; the instrumentation skips `traceparent` when a message already has 10. |
| No Express route spans, only bare `POST` | The ESM loader hook did not register. `instrumentation.js` must be loaded with `--import`, not imported from `server.js`. |
