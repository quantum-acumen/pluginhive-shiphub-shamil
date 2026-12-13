# ShipHub architecture

ShipHub lets an admin create orders and lets sellers ship their items: compare
carrier rates, buy a label, and follow the shipment live. It is split into an
**Order service** (`shiphub-api`), a **Tracking service** (`shiphub-tracking`)
and a **mock carrier** (`shiphub-carrier`) that stands in for real carriers.

## System overview

```mermaid
flowchart LR
    subgraph Browser
        WEB["Web app<br/>React · shiphub-web"]
    end

    subgraph Order["Order service · shiphub-api"]
        API["api<br/>GraphQL · REST · Socket.IO<br/>:3000"]
        OW["shiphub-worker<br/>shipment updates"]
    end

    subgraph Tracking["Tracking service · shiphub-tracking"]
        TAPI["tracking-api<br/>internal read API<br/>:3001, not published"]
        TW["tracking-worker<br/>event history"]
    end

    subgraph Carrier["Mock carrier · shiphub-carrier"]
        CAPI["carrier API<br/>Mock Express · Swift Post<br/>:4000"]
        CW["carrier-worker<br/>webhook outbox"]
    end

    subgraph AWS
        Q1[["SQS shiphub-queue<br/>+ DLQ"]]
        Q2[["SQS tracking-result-queue<br/>+ DLQ"]]
        S3[("S3 labels bucket<br/>private")]
    end

    PG[("PostgreSQL shiphub<br/>quotes · shipments")]
    MG[("MongoDB<br/>orders · items")]
    TPG[("PostgreSQL shiphub_tracking<br/>tracking events")]
    RD[("Redis<br/>rate + tracking cache")]

    WEB -- "GraphQL / Socket.IO" --> API
    API -- "rates, booking<br/>(timeout + circuit breaker)" --> CAPI
    CW -- "signed webhooks<br/>(retried)" --> API
    API -- "publish each event<br/>to both queues" --> Q1
    API --> Q2
    API -- "labels, manifests" --> S3
    API --- PG
    API --- MG
    Q1 --> OW
    OW --- PG
    OW --- MG
    OW -- "item updated<br/>(x-internal-key)" --> API
    Q2 --> TW
    TW --- TPG
    API -- "history read<br/>(x-internal-key, 1.5 s timeout)" --> TAPI
    TAPI --- TPG
    API -. "cache, optional" .- RD
    OW -. "invalidate" .- RD
```

Dotted lines are optional: Redis only speeds things up, and every read falls
back to the database. Monitoring is drawn separately below.

Each service owns its data. Neither reads the other's database: the Order
service talks to the Tracking service only through SQS (writes) and one
internal HTTP read.

## Services

| Service | Owns | Talks to |
| :--- | :--- | :--- |
| `api` | Orders and items (MongoDB), quotes and shipments (PostgreSQL `shiphub`), labels (S3) | Carriers over HTTP, both SQS queues, `tracking-api`, browsers over Socket.IO |
| `shiphub-worker` | Applying carrier events to shipments and items | `shiphub-queue`, PostgreSQL, MongoDB, `api` (to push live updates) |
| `tracking-api` | Read API for tracking history | Its own PostgreSQL database `shiphub_tracking` |
| `tracking-worker` | Tracking event history | `tracking-result-queue`, `shiphub_tracking` |
| `shiphub-carrier` + `carrier-worker` | Mock carrier rates, bookings, tracking scans, webhook delivery with retries | `api` (`POST /webhooks/carriers`) |

Ports and how to run everything: [README.md](README.md).

### Monitoring

```mermaid
flowchart LR
    subgraph Apps["Every ShipHub process"]
        direction TB
        A1["api · shiphub-worker"]
        A2["tracking-api · tracking-worker"]
    end

    PROM["Prometheus :9090<br/>metrics, SLO rules"]
    GRAF["Grafana :3002<br/>dashboard"]
    JAEG["Jaeger :16686<br/>traces"]
    CW["CloudWatch<br/>queue + DLQ alarms"]
    Q[["SQS queues"]]

    PROM -- "scrape /metrics every 5 s" --> Apps
    Apps -- "OTLP spans" --> JAEG
    GRAF -- "queries" --> PROM
    CW -- "watches" --> Q
```

All three UIs listen on `127.0.0.1` only. Logs are JSON with the correlation
ID and trace ID on every line, so a log line leads to its trace.

## Main flows

### 1. Rates and label purchase

```mermaid
sequenceDiagram
    autonumber
    actor Seller
    participant API as api
    participant C as Mock carrier
    participant PG as PostgreSQL
    participant Q as SQS (both queues)

    Seller->>API: getShippingRates(itemId)
    API->>API: Redis rates:v1:<carrier>:<lane>:<grams>
    alt cache miss
        API->>C: rates, per carrier in parallel<br/>(timeout, circuit breaker)
        C-->>API: rates (cached 5 min)
    end
    API->>PG: save quotes (expire in 15 min)
    API-->>Seller: rates per carrier (a failing carrier does not hide the others)

    Seller->>API: purchaseShippingLabel(quoteId, idempotencyKey)
    API->>PG: create shipment BOOKING (one active per item)
    API->>C: book
    C-->>API: tracking number
    API->>PG: shipment BOOKED
    API->>Q: SHIPMENT.TRACKING_UPDATED (BOOKED)
    API-->>Seller: label
```

The same `idempotencyKey` returns the same shipment, so a retried click never
buys two labels.

### 2. Carrier events (label, scans, delivery)

```mermaid
sequenceDiagram
    autonumber
    participant CW as carrier-worker
    participant API as api
    participant S3
    participant Q1 as shiphub-queue
    participant Q2 as tracking-result-queue
    participant OW as shiphub-worker
    participant TW as tracking-worker
    actor Seller

    CW->>API: POST /webhooks/carriers (HMAC signed)
    alt label event
        API->>S3: store labels/<shipmentId>.svg
    end
    API->>Q1: event
    API->>Q2: same event
    API-->>CW: 202 (else the outbox retries with backoff)

    Q1->>OW: event
    OW->>OW: update shipment + order item<br/>(skip repeated eventId, never move backwards)
    OW->>API: item updated (x-internal-key)
    API-->>Seller: Socket.IO seller:item:updated

    Q2->>TW: event
    TW->>TW: store in tracking_events<br/>(eventId is the primary key)
```

Two queues, not one: two consumers on one SQS queue would *split* the
messages instead of both receiving every event. Failure handling, DLQs and IAM:
[docs/architecture/events.md](docs/architecture/events.md).

### 3. Reading tracking history

```mermaid
sequenceDiagram
    autonumber
    actor Seller
    participant API as api
    participant TAPI as tracking-api
    participant PG as PostgreSQL shiphub

    Seller->>API: shipmentTracking(shipmentId)
    API->>PG: shipment status, source of truth (Redis cache first)
    API->>TAPI: GET /internal/v1/shipments/:id/tracking<br/>x-internal-key, 1.5 s timeout
    alt Tracking service answers
        TAPI-->>API: events
        API-->>Seller: historySource TRACKING_SERVICE
    else timeout, error or 404
        API-->>Seller: order copy, historySource ORDER_FALLBACK
    end
```

## Data ownership

| Data | Owner | Store |
| :--- | :--- | :--- |
| Orders, order items, item status | Order service | MongoDB |
| Quotes, shipments, shipment status | Order service | PostgreSQL `shiphub` |
| Label and manifest files | Order service | S3, private; sellers get 15-minute signed links |
| Tracking event history | Tracking service | PostgreSQL `shiphub_tracking` |
| Carrier bookings and webhook outbox | Mock carrier | PostgreSQL `mock_carrier` |

## Cross-cutting

- **Correlation IDs:** every request and SQS message carries `x-correlation-id`;
  search one ID across all services' logs.
- **Idempotency:** consumers skip a repeated `eventId`; label purchase uses an
  idempotency key.
- **Failure isolation:** a carrier outage opens its circuit breaker; a Tracking
  service outage only switches history to the fallback; events wait in their
  queue until a worker is back.
- **Security:** carrier webhooks are HMAC-signed, internal calls need
  `x-internal-key`, `tracking-api` is not published on the host, the S3 bucket
  is private. Details: [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

- **Caching:** Redis caches carrier rates (5 min, cleared when a carrier's
  rates change or it is disabled) and the shipment row for tracking (60 s,
  cleared on every shipment write). Redis down means slower, never broken.
- **Observability:** JSON logs with correlation and trace IDs, Prometheus
  metrics (HTTP, GraphQL, webhooks, queue depth, cache hit/miss), OpenTelemetry
  traces across HTTP and SQS in Jaeger.
- **Health and alerting:** `/health/live` and `/health/ready` (503 when
  Postgres, Mongo or SQS is down); CloudWatch alarms on tracking queue depth,
  oldest message age and both DLQs; SLOs of 99.5% API availability and 99%
  tracking events stored over 28 days.

## Further reading

| Topic | Document |
| :--- | :--- |
| Event flow, failure modes, DLQs, S3 and IAM | [docs/architecture/events.md](docs/architecture/events.md) |
| Why tracking is its own service | [shiphub-tracking/docs/architecture/service-boundaries.md](shiphub-tracking/docs/architecture/service-boundaries.md) |
| Trade-offs of the split | [shiphub-tracking/docs/architecture/trade-offs.md](shiphub-tracking/docs/architecture/trade-offs.md) |
| Event contract v1 | [shiphub-tracking/docs/contracts/tracking-events-v1.md](shiphub-tracking/docs/contracts/tracking-events-v1.md) |
| Debugging finding (live session) | [shiphub-tracking/docs/findings/iteration-7-debugging.md](shiphub-tracking/docs/findings/iteration-7-debugging.md) |
| Caching (Redis) | [docs/architecture/caching.md](docs/architecture/caching.md) |
| Logs | [docs/architecture/logging.md](docs/architecture/logging.md) |
| Metrics and dashboard | [docs/architecture/metrics.md](docs/architecture/metrics.md) |
| Tracing | [docs/architecture/tracing.md](docs/architecture/tracing.md) |
| Health checks | [docs/architecture/health.md](docs/architecture/health.md) |
| Alarms and SLOs | [docs/architecture/alerting.md](docs/architecture/alerting.md) |
| API reference | [docs/api.md](docs/api.md) |
