# Structured logging

## Observability: logs, metrics, traces

- **Logs**: one record for each thing that happened, such as a request served, an event stored or an error. They are the most detailed signal and the one this page covers.
- **Metrics**: numbers grouped over time, such as request rate, error rate, p95 latency or queue depth. They are cheap to store and good for alerts, but they can't explain a single request.
- **Traces**: the path one request takes through every service, with timings for each step.

A **correlation ID** in every log line lets you line up all the log lines
that one request produced, across services and queues. OpenTelemetry traces
([tracing.md](tracing.md)) add the timings, and every log line written inside
a span also carries its `traceId` and `spanId`, so you can jump from a log
line to its trace in Jaeger.

**Structured logging** means each line is a JSON object with named fields
(`"shipmentId":"…"`) rather than free text. Tools like CloudWatch Logs Insights,
Loki or a small script can then filter on a field exactly, instead of guessing with
regular expressions.

## Where logs come from

| Process | `service` value | Code |
|---|---|---|
| Order API | `shiphub-api` | [shiphub-api/lib/logger.js](../../shiphub-api/lib/logger.js) |
| Order worker | `shiphub-worker` | same logger, `setLogService` in `worker.js` |
| Tracking API | `shiphub-tracking` | [shiphub-tracking/src/lib/logger.js](../../shiphub-tracking/src/lib/logger.js) |
| Tracking worker | `shiphub-tracking-worker` | same logger, `setLogService` in `src/worker.js` |

The two `logger.js` files are identical apart from the config import and the
default service name. Change them together. Each process writes one JSON
object per line to stdout. Docker (locally) or the platform (in AWS) collects
the lines, and the app never writes log files itself. You can override the
service name with `SERVICE_NAME`.

## Fields

### Core fields (on every line)

| Field | Example | Notes |
|---|---|---|
| `timestamp` | `2026-12-13T10:15:02.114Z` | ISO 8601, UTC |
| `level` | `info` | `debug`, `info`, `warn`, `error` |
| `service` | `shiphub-tracking-worker` | Which process wrote the line |
| `message` | `Tracking event stored` | Short text for people to read. Don't build it from data. |
| `correlationId` | `9f1c…` | Present whenever a request or message is in scope |
| `traceId` | `db4995504776365d6c569de04716e6d8` | Present when tracing is on and a span is active. Paste it into Jaeger ([tracing.md](tracing.md#finding-a-trace)). |
| `spanId` | `87f4a2bbafcdf762` | The span that was active when the line was written |

Callers cannot overwrite the first four fields.

### Context fields (when relevant)

| Field | Meaning |
|---|---|
| `event` | Name of what happened, `area.thing[.result]` (see below). Search on this field, not on `message`. |
| `outcome` | `success`, `failure` or `duplicate` |
| `shipmentId`, `eventId`, `quoteId`, `carrierCode`, `status` | Business IDs |
| `messageId`, `receiveCount`, `worker`, `retryDelaySeconds` | Queue processing details |
| `method`, `path`, `statusCode` | HTTP (path only, never the query string) |
| `durationMs` | Time taken, in whole milliseconds |
| `error` | `{ name, message, code?, status?, retryable?, stack, cause? }` |

## Correlation ID

1. Each HTTP request takes the `x-correlation-id` request header if it is valid (8 to 100 characters from `[A-Za-z0-9._:-]`). Otherwise the service creates a UUID. The service echoes the ID back in the response header.
2. The ID is kept in `AsyncLocalStorage`, so every log line in that request gets it automatically. Nobody has to pass it along by hand.
3. Outgoing carrier HTTP calls, and the order worker's call to `/internal/events/item-updated`, send the ID in the same header.
4. Every tracking event published to SNS/SQS carries `correlationId` in the message body ([contract](../../shiphub-tracking/docs/contracts/tracking-events-v1.md)).
5. Both workers read the ID from the message *before* processing it. Their success and failure lines then carry the same ID the API logged.

## Log levels

| Level | When |
|---|---|
| `error` | Something failed and needs attention: an unhandled error, a 5xx response, a message that failed and will be retried, or a database or queue failure |
| `warn` | Expected but unusual: a 4xx response, Redis down (falls back to the database), an unsupported event, a publish that failed after a committed booking |
| `info` | Normal business and lifecycle events: request completed, shipment booked, event published, stored or processed, service started or stopped |
| `debug` | Noise you only want while investigating: cache hits and misses, healthcheck requests |

The default is `info`. Set it with `LOG_LEVEL` (`debug`, `info`, `warn` or `error`).

## What is never logged

- Passwords, tokens, API keys, cookies, signatures, session data and `Authorization` headers. Any field whose **key** matches `password|secret|token|authorization|cookie|api-key|credential|signature|private-key|session|jwt` is replaced with `[REDACTED]`, at any depth.
- Bearer tokens and JWTs that appear inside text, such as error messages or stacks. These are replaced as well.
- Request and response bodies, headers and query strings. The request logger records only method, path, status and duration.
- Long strings. Anything over 2000 characters is cut short.

Redaction is a safety net. The rule still applies: pass the fields you need
(`shipmentId`), never a whole object (`req.body`, `shipment`).

## Event names

**Both services**

| Event | Level | Meaning |
|---|---|---|
| `http.request` | info / warn / error | Request finished (level comes from the status code) |
| `http.error` | error / warn | Error handler caught an error |
| `service.started` / `service.stopping` / `service.stopped` | info | Process lifecycle |
| `service.start.failed` / `service.stop.failed` / `service.stop.forced` | error | Lifecycle failures |
| `worker.started` / `worker.stopped` | info | Queue consumers started or stopped |
| `db.connected` / `db.created` / `db.exists` | info | Database startup |
| `db.pool.error` / `db.disconnect.failed` | error | Database failures |
| `queue.poll.failed` / `queue.visibility.failed` | error | SQS failures |
| `metrics.started` | info | Worker `/metrics` server listening ([metrics.md](metrics.md)) |
| `metrics.queue_depth.failed` / `metrics.queue_depth.recovered` | warn / info | SQS queue depth could not be read (logged once), and when it works again |

**Order service (`shiphub-api`, `shiphub-worker`)**

| Event | Meaning |
|---|---|
| `carrier.request` | Call to a carrier API (`info` on success, `warn` with `statusCode` and `error` on failure; always `durationMs`) |
| `shipment.booked` / `shipment.booking.failed` | Carrier booking result |
| `booking.publish.failed` | Booking committed but its tracking event could not be published |
| `carrier.webhook.accepted` | Carrier webhook validated and accepted |
| `tracking.event.published` | Tracking event sent to SNS |
| `shipment.webhook.acknowledged` / `shipment.webhook.processed` / `shipment.webhook.failed` | Order worker applied (or failed to apply) a carrier status update |
| `queue.retry.scheduled` | Message will be retried later |
| `manifest.upload.failed` / `item.sync.failed` | Side effects that failed |
| `cache.hit` / `cache.miss` / `cache.invalidate` / `cache.error` | Redis cache (`debug`, except `cache.error`) |
| `redis.up` / `redis.down` | Redis connection state |

**Tracking service (`shiphub-tracking`, `shiphub-tracking-worker`)**

| Event | Meaning |
|---|---|
| `tracking.event.stored` | Event written to tracking history (`outcome: duplicate` if already stored) |
| `tracking.event.processed` | SQS message handled and deleted (with `durationMs`) |
| `tracking.event.unsupported` | Contract version or type not supported |
| `tracking.event.failed` | Processing failed; message will be retried |

## Following one request across both services

Example: a carrier status webhook. Send it with a known ID, or read the ID
from the `x-correlation-id` response header.

```bash
docker compose up -d
# ...trigger a carrier webhook / book a shipment, note the x-correlation-id...
scripts/trace-logs.sh <correlation-id>            # last hour
scripts/trace-logs.sh <correlation-id> --since 10m
```

The script reads the logs of `api`, `shiphub-worker`, `tracking-api` and
`tracking-worker`, keeps only the lines with that `correlationId`, and prints
them in time order. Expected shape:

```json
{"timestamp":"…02.101Z","service":"shiphub-api","level":"info","event":"carrier.webhook.accepted","outcome":"success","shipmentId":"…","eventId":"…"}
{"timestamp":"…02.130Z","service":"shiphub-api","level":"info","event":"tracking.event.published","outcome":"success","shipmentId":"…","eventId":"…"}
{"timestamp":"…02.142Z","service":"shiphub-api","level":"info","event":"http.request","outcome":"success","durationMs":48}
{"timestamp":"…02.310Z","service":"shiphub-worker","level":"info","event":"shipment.webhook.processed","outcome":"success","shipmentId":"…","eventId":"…"}
{"timestamp":"…02.355Z","service":"shiphub-tracking-worker","level":"info","event":"tracking.event.stored","outcome":"success","shipmentId":"…","eventId":"…"}
{"timestamp":"…02.360Z","service":"shiphub-tracking-worker","level":"info","event":"tracking.event.processed","outcome":"success","durationMs":21}
```

Without the script:

```bash
docker compose logs --no-log-prefix api shiphub-worker tracking-api tracking-worker \
  | CORRELATION_ID=<id> node scripts/trace-logs.mjs
```

CloudWatch Logs Insights (AWS):

```
fields @timestamp, service, level, event, outcome, shipmentId, durationMs
| filter correlationId = "<id>"
| sort @timestamp asc
```
