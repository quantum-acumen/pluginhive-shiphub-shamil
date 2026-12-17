# ShipHub architecture

## What ShipHub does, in one sentence

An admin creates orders. Each **seller** ships their items: compare carrier
prices, buy a label, and watch the shipment move until it is delivered.

## The parts

ShipHub is three small services plus the stores they use.

| Part | What it does | Folder |
| :--- | :--- | :--- |
| **Order service** | The main API the web app talks to. Owns orders, shipments and labels. | `shiphub-api` |
| **Tracking service** | Stores the history of every tracking event ("picked up", "delivered"). | `shiphub-tracking` |
| **Mock carrier** | A fake carrier, standing in for real ones like DHL. | `shiphub-carrier` |
| **Web app** | The React site that sellers and admins use. | `shiphub-web` |

```mermaid
flowchart LR
    WEB["Web app"] --> API["Order service<br/>(api + worker)"]
    API --> CAR["Mock carrier"]
    CAR -- "webhooks" --> API
    API -- "events" --> SQS[["SQS queues"]]
    SQS --> API
    SQS --> TRK["Tracking service"]
    API -- "read history" --> TRK

    API --- PG[("PostgreSQL<br/>shipments")]
    API --- MG[("MongoDB<br/>orders")]
    API --- S3[("S3<br/>labels")]
    API -.- RD[("Redis<br/>cache")]
    API -.- OS[("OpenSearch<br/>search, dev only")]
    TRK --- TPG[("PostgreSQL<br/>tracking events")]
```

Solid lines are required. Dotted lines are optional extras: if Redis or
OpenSearch is down, ShipHub still works, only slower or with simpler search.

## The rules the design follows

1. **Each service owns its own data.** The Tracking service never reads the
   Order service's database, and the other way round.
2. **Services talk through queues, not directly**, so one service going down
   does not take the others with it.
3. **Postgres and MongoDB are the source of truth.** Redis, OpenSearch and the
   read model are copies that can be rebuilt.
4. **Every message can arrive twice.** Each event has an `eventId`, and
   anything already seen is skipped.

## Step by step: the life of a shipment

### Step 1: The admin creates an order

The web app sends a GraphQL mutation to the Order service. The order and its
items are saved in **MongoDB**. Each item belongs to one seller.

### Step 2: The seller asks for shipping prices

The Order service asks every carrier for a price, all at the same time.

- Prices are cached in **Redis** for 5 minutes, so asking twice is fast.
- Each carrier call has a timeout and a **circuit breaker**: if one carrier
  is broken, the seller still sees the other carriers' prices.
- The quotes are saved in **PostgreSQL** and expire after 15 minutes.

### Step 3: The seller buys a label

1. The Order service creates a shipment in PostgreSQL with status `BOOKING`.
2. It books with the carrier and gets back a **tracking number**.
3. The shipment becomes `BOOKED`.
4. The button sends an **idempotency key**, so a double click never buys two
   labels.

### Step 4: The carrier sends updates (webhooks)

As the parcel moves, the carrier calls `POST /webhooks/carriers`.

1. The Order service checks the **HMAC signature**, to be sure it really is the carrier.
2. If the update contains a label, the file is saved in **S3** (private).
3. The event is put on **two SQS queues**, one for each consumer.
4. It answers `202 Accepted` right away. If the carrier doesn't get that
   answer, it retries later.

> Why two queues? On one SQS queue, two consumers would *share* the
> messages, with each getting half. With two queues, each gets every event.

### Step 5: The workers process the event

Both queues are processed in parallel:

- **Order worker** (`shiphub-worker`): updates the shipment and the order
  item. A status never goes backwards, so "delivered" can't turn back into
  "in transit". It then tells the API, which pushes the change to the
  seller's browser live over **Socket.IO**.
- **Tracking worker** (`tracking-worker`): saves the event in the tracking
  history database.

If a message keeps failing, it moves to a **dead-letter queue (DLQ)** and
an alarm fires.

### Step 6: The seller looks at tracking history

The Order service asks the Tracking service for the history, with a **1.5 s
timeout**. If the Tracking service is slow or down, the Order service answers
from its own copy instead (`historySource: ORDER_FALLBACK`). The seller
always gets an answer.

### Step 7: The seller searches their shipments

The seller shipments page filters by status, carrier, date, customer or
product, and has one free-text search box.

- **In production**, the search runs on PostgreSQL (`ILIKE`).
- **In local dev**, it can use **OpenSearch**, which also handles typos
  ("Ailce" finds "Alice"). OpenSearch returns only the matching IDs, and
  the rows are still read from PostgreSQL.
- The `orders` index holds one document per order, and the **document ID is
  the order ID**. Customer and item names are `text` (searched by words, with
  typos allowed); status, IDs, carrier and tracking number are `keyword`
  (exact filters). It is kept up to date from the same order events as step
  8 (`OrderCreated`, `ShipmentStatusChanged`), and a late event never
  overwrites a newer status.
- Why not OpenSearch in production: [ADR 0001](docs/adr/0001-no-opensearch-in-production.md).

### Step 8: The seller dashboard (read model)

The dashboard shows each seller a count of items by status. Counting across
all orders on every page load would be slow, so a ready-made summary
(`order_status_view` in MongoDB) is updated after every change. This is
called a **read model** (CQRS): one place to write, another shaped for
reading.

## Where each piece of data lives

| Data | Store | Owner |
| :--- | :--- | :--- |
| Orders and items | MongoDB | Order service |
| Quotes and shipments | PostgreSQL `shiphub` | Order service |
| Label files | S3 (private, 15-minute links) | Order service |
| Dashboard summary | MongoDB `order_status_view` | Order service (rebuildable) |
| Search indexes (`orders`, `shipments`) | OpenSearch (dev only) | Order service (rebuildable) |
| Tracking history | PostgreSQL `shiphub_tracking` | Tracking service |

## Keeping it safe and visible

| Concern | How |
| :--- | :--- |
| **Login** | JWT access token plus a refresh token in an `HttpOnly` cookie. Roles: admin and seller. |
| **Webhooks** | HMAC-signed by the carrier. |
| **Internal calls** | Need an `x-internal-key`. The Tracking API is not exposed outside Docker. |
| **Logs** | JSON, with a **correlation ID** on every line, so one request can be followed across all services. |
| **Metrics** | Prometheus scrapes every service and Grafana shows the dashboard: requests, errors, queue depth, cache hits, search index latency. |
| **Traces** | OpenTelemetry sends traces to Jaeger, showing one request's path through HTTP and SQS. |
| **Health and alarms** | `/health/live` and `/health/ready`. CloudWatch alarms on queue depth and the DLQs. |

## How to explain it (talking order)

1. What ShipHub does (one sentence).
2. The three services and why tracking is separate (each owns its data).
3. Walk through steps 1 to 6 with the diagram: order, price, label, webhook, queues, history.
4. Point out the failure handling on the way: circuit breaker, idempotency key, two queues, DLQ, tracking fallback.
5. Steps 7 and 8: search and the dashboard read model, as copies of the real data.
6. End with how you see it running: logs, metrics, traces, alarms.

## More detail

| Topic | Document |
| :--- | :--- |
| Events, queues, DLQs | [docs/architecture/events.md](docs/architecture/events.md) |
| Caching | [docs/architecture/caching.md](docs/architecture/caching.md) |
| Logs / metrics / traces | [logging.md](docs/architecture/logging.md), [metrics.md](docs/architecture/metrics.md), [tracing.md](docs/architecture/tracing.md) |
| Health and alarms | [health.md](docs/architecture/health.md), [alerting.md](docs/architecture/alerting.md) |
| Why no OpenSearch in production | [docs/adr/0001-no-opensearch-in-production.md](docs/adr/0001-no-opensearch-in-production.md) |
| API reference | [docs/api.md](docs/api.md) |
| Security review | [SECURITY_REVIEW.md](SECURITY_REVIEW.md) |
| How to run it | [README.md](README.md) |
