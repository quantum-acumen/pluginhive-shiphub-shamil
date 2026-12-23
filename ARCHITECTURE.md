# ShipHub architecture

This document follows the same order as the ShipHub presentation:

1. The system
2. One shipment, step by step
3. Failure handling
4. Security
5. Observability and debugging
6. Tests and deployment

The diagrams are Mermaid, so GitHub and VS Code draw them.

For a short, diagram-only version to present from, see
[docs/SLIDES.md](docs/SLIDES.md).

---

## 1. The system

### What ShipHub does

An **admin** creates orders. Each **seller** ships their own items: they
compare carrier prices, buy a label, and watch the parcel until it is
delivered. A **carrier** gives prices, books parcels and sends status updates
back by webhook.

| Actor | Can do |
| :--- | :--- |
| Admin | Create orders. Each order item belongs to one seller. |
| Seller | See and ship **only their own** items. Get prices, buy labels, follow tracking live. |
| Carrier | Give prices, book parcels, send webhooks. Here: a mock carrier playing two carriers, Mock Express and Swift Post. |

### The parts

```mermaid
flowchart LR
    WEB["Web app<br/>React"] -->|"GraphQL + JWT"| API["Order service<br/>shiphub-api"]
    API -->|"rates, booking"| CAR["Mock carrier<br/>shiphub-carrier"]
    CAR -->|"signed webhook"| API
    API -->|"every event"| Q[["SQS: 2 queues<br/>each with a DLQ"]]
    Q --> OW["Order worker<br/>shiphub-worker"]
    Q --> TRK["Tracking service<br/>api + worker"]
    API -.->|"read history, 1.5 s timeout"| TRK

    OW --> MG[("MongoDB<br/>orders, read model")]
    API --> PG[("PostgreSQL shiphub<br/>quotes, shipments")]
    API --> S3[("S3<br/>label files")]
    TRK --> TPG[("PostgreSQL shiphub_tracking<br/>tracking events")]
    API -.- OPT[("Redis cache<br/>OpenSearch<br/>optional")]
```

| Part | What it does | Folder |
| :--- | :--- | :--- |
| **Order service** | The API the web app talks to. Owns orders, quotes, shipments and labels. | `shiphub-api` (`src/server.js`) |
| **Order worker** | Applies carrier events to shipments and orders; pushes live updates. | `shiphub-api` (`src/worker.js`) |
| **Tracking service** | Stores the history of every tracking event. Internal only. | `shiphub-tracking` |
| **Mock carrier** | A fake carrier with two APIs, standing in for real ones like DHL. | `shiphub-carrier` |
| **Web app** | The React site for admins and sellers. | `shiphub-web` |

Dotted lines are optional: if Redis or OpenSearch is down, ShipHub still works,
only slower or with simpler search.

### Four rules the design follows

1. **Each service owns its data.** No service reads another's database. The
   Order service asks the Tracking service over HTTP.
2. **Services talk through queues.** A service that is down only delays its own
   work; its events wait in its queue. Nothing is lost.
3. **One source of truth.** PostgreSQL and MongoDB are the truth. Redis,
   OpenSearch and the dashboard read model are copies that can be rebuilt.
4. **Every message can arrive twice.** Each event has an `eventId`, and
   anything already seen is skipped, so retries and replays are safe.

### Where each piece of data lives

| Data | Store | Owner |
| :--- | :--- | :--- |
| Orders and items | MongoDB | Order service |
| Dashboard summary (`order_status_view`) | MongoDB | Order service (rebuildable) |
| Quotes, shipments, users, refresh sessions | PostgreSQL `shiphub` | Order service |
| Label files | S3, private, 15-minute signed links | Order service |
| Rate and tracking cache | Redis | Order service (optional, rebuildable) |
| Search index `orders` | OpenSearch | Order service (optional, rebuildable) |
| Tracking history | PostgreSQL `shiphub_tracking` | Tracking service |

### API code layout

The Order service (`shiphub-api/src`) is split by feature, not by layer. Each
module holds its own routes, resolvers, services, repositories and schema.

```
src/
├── app.js  server.js  worker.js  instrumentation.js   entry points
├── core/       infrastructure: config, clients, errors, logging, metrics, security
├── modules/    auth, health, items, orders, carriers, shipments, sellers
├── graphql/    joins each module's schema and resolvers into one schema
├── routes/     /internal routes behind the service key
└── sockets/    registers each module's socket handlers
```

| Module | Owns | Uses |
| :--- | :--- | :--- |
| `auth` | Login, tokens, refresh sessions, the `authenticate` middleware | |
| `health` | `/health` checks of PostgreSQL, MongoDB, SQS, Redis | |
| `items` | The product catalog | |
| `orders` | Orders, order-item statuses, `order_status_view`, order search, live item updates | `items` |
| `carriers` | Carrier adapters and circuit breakers, carrier statuses, webhook signatures and formats, rates, quotes | `orders` |
| `shipments` | Label purchase, carrier webhooks, tracking, the tracking-result worker, shipment search, labels | `carriers`, `orders` |
| `sellers` | Seller profiles, the seller dashboard and search | `orders`, `shipments` |

Three rules keep the modules apart, and `npm run lint` enforces them:

1. A module is used only through its `index.js`. Other files are private.
2. `core/` never imports a module. What it needs (the socket auth, for example)
   is passed in by `server.js`.
3. Modules never import the entry files, `graphql/`, `routes/` or `sockets/`.

---

## 2. One shipment, step by step

```mermaid
sequenceDiagram
    autonumber
    actor Admin
    actor Seller
    participant API as Order service
    participant C as Carrier
    participant Q as SQS (2 queues)
    participant W as Order worker
    participant T as Tracking service

    Admin->>API: createOrder (Idempotency-Key)
    Seller->>API: shopRates
    API->>C: get rates (all carriers in parallel)
    Seller->>API: buy label (Idempotency-Key)
    API->>C: book → tracking number
    C-->>API: webhook (HMAC signed)
    API->>Q: event to both queues
    API-->>C: 202 Accepted
    Q->>W: update shipment + order item
    W-->>Seller: live update (Socket.IO)
    Q->>T: store event in history
    Seller->>API: shipmentTracking
    API->>T: get history (1.5 s timeout)
```

### Step 1: The admin creates an order

- The web app sends the GraphQL mutation `createOrder` with a JWT. Only the
  `ADMIN` role may call it.
- `validateNewOrder` checks every field and business rule before anything is
  saved.
- The order and its items are saved in **MongoDB**. Each item belongs to one
  seller. An `OrderCreated` event updates the dashboard read model.

**Idempotency key.** The request carries an `Idempotency-Key`. ShipHub stores
the key with a hash of the normalised request (a unique index, so two parallel
requests cannot both win):

| Case | Answer |
| :--- | :--- |
| Same key, same data | The first order is returned; no second order |
| Same key, different data | `422` |
| First request still running | `409` |

### Step 2: The seller compares carrier prices

- The Order service asks **every carrier at the same time**.
- Each call has a **timeout** and a **circuit breaker**. After 3 failures that
  carrier is skipped for 30 s, and the seller gets a fast `503` for it instead
  of waiting.
- Rates are cached in **Redis for 5 minutes**. The key is
  `rates:v1:<carrier>:<from>:<to>:<grams>`; it holds no seller data.
- Each quote is saved in **PostgreSQL** for that seller and **expires after
  15 minutes**. The cache TTL is capped at 15 minutes, so a quote is never
  built from older rates.
- Redis down → counts as a miss; the carriers are asked directly.

### Step 3: The seller buys a label

```mermaid
stateDiagram-v2
    [*] --> BOOKING: quote checked (owner, not expired)
    BOOKING --> BOOKED: carrier returns a tracking number
    BOOKING --> FAILED: carrier clearly says no
    BOOKING --> UNKNOWN: timeout or carrier 5xx
    BOOKED --> IN_TRANSIT: webhooks
    IN_TRANSIT --> DELIVERED
```

1. The quote must belong to the seller (the seller ID comes from the JWT) and
   must not be expired.
2. A shipment is reserved with status `BOOKING`. Only **one active shipment
   per item**; a second attempt gets `409`.
3. The carrier books the parcel and returns a **tracking number**. The
   shipment becomes `BOOKED`.
4. The label is saved in a **private S3 bucket**. The seller gets a link that
   works for 15 minutes.

**Why `UNKNOWN` and not `FAILED`?** After a timeout we don't know whether the
carrier booked the parcel. Calling it `FAILED` would invite the seller to
retry and pay for a second label. A double click sends the same idempotency
key, so it books only once.

### Step 4: The carrier sends an update by webhook

1. The carrier calls `POST /webhooks/carriers`.
2. ShipHub checks the **HMAC-SHA256 signature** with **that carrier's own
   secret**, and the timestamp. A bad signature, or a timestamp more than
   5 minutes old, gets `401`.
3. An adapter turns each carrier's format into one event: `eventId`,
   `reference`, `status`, `occurredAt`. A bad payload gets `400`.
4. The event goes onto **two SQS queues**, and ShipHub answers `202 Accepted`
   at once. If SQS fails, the carrier gets a `5xx` and retries later (up to 6
   attempts, with backoff).

> **Why two queues?** On one SQS queue, two consumers *share* the messages:
> each gets about half. With one queue per consumer, both get every event.

### Step 5: Two workers process the event in parallel

| Worker | What it does |
| :--- | :--- |
| **Order worker** (`shiphub-worker`) | One PostgreSQL transaction with `SELECT … FOR UPDATE`. Skips an `eventId` it has seen. A status **never moves backwards**. Then it syncs the MongoDB item and asks the API to push the change over Socket.IO to the seller's room. |
| **Tracking worker** (`tracking-worker`) | Validates the event against its contract, then stores it in `tracking_events` with `eventId` as the primary key, so a duplicate is a no-op. |

```mermaid
flowchart LR
    M["Message received"] --> P{"Processed?"}
    P -->|"yes"| D["Delete message"]
    P -->|"permanent error<br/>bad JSON, unknown shipment"| L["Log and delete<br/>(never retried)"]
    P -->|"temporary error<br/>DB or network"| R["Retry after<br/>10, 20, 40, 80, 120 s"]
    R --> M
    R -->|"too many tries<br/>3 order / 10 tracking"| DLQ[["Dead-letter queue<br/>+ alarm"]]
```

A message is deleted only after it succeeds. The DLQ holds only messages worth
replaying. After the fix, "Start DLQ redrive" in the SQS console is safe,
because both consumers are idempotent.

### Step 6: The seller looks at tracking history

- The Order service asks the Tracking service over internal HTTP, with an
  `x-internal-key` and a **1.5 s timeout**. The Tracking API is never exposed
  outside the private network.
- **The seller always gets an answer.** If the Tracking service is slow or
  down, the Order service answers from its own copy, marked
  `historySource: ORDER_FALLBACK`. When the Tracking service is back, the
  source is `TRACKING_SERVICE` again.
- The shipment summary is cached in Redis for 60 s (`tracking:v1:<shipmentId>`).
  The owner is stored in the entry and **checked on every read**. Every write
  to a shipment clears its key after the commit.

### Step 7: Search and the seller dashboard

**Search** ([ADR 0002](docs/adr/0002-seller-order-search.md), which replaces ADR 0001):

- **Structured filters** (status, carrier, tracking number, date) are answered
  by **database indexes**: about 20 documents read per page.
- **Customer and product names** use **OpenSearch fuzzy matching**, so
  "customor 1" finds Customer 1. OpenSearch returns order IDs only; the rows
  still come from the database.
- **OpenSearch down or not configured** → a database `contains` query. Slower,
  and no typo tolerance, but the page works.
- The `orders` index has one document per order, and the document ID is the
  order ID. It is kept up to date from the same order events, and a late event
  never overwrites a newer status.

**Dashboard read model (CQRS).** Each seller sees a count of items by status.
Counting all orders on every page load would be slow, so `order_status_view` in
MongoDB is updated after every change: one place to write, another shaped for
reading. It can be rebuilt with `npm run db:rebuild-view`.

---

## 3. Failure handling

| Failure | What ShipHub does | What the user sees |
| :--- | :--- | :--- |
| A carrier API is down | Breaker opens after 3 failures; fast `503` for 30 s | Other carriers' prices |
| Booking times out | Shipment marked `UNKNOWN`, not `FAILED` | No second label bought by mistake |
| Same webhook twice | `eventId` already seen → skipped in both services | Nothing changes |
| Event arrives late | Kept in history; status never goes backwards | The correct latest status |
| Database blip in a worker | Retry at 10 → 120 s, then DLQ and an alarm | A short delay |
| Bad message in a queue | `PermanentError`: deleted and logged, never retried | Nothing; engineers see the log |
| Tracking service down | Events wait in its queue; API uses its own copy | History, marked `ORDER_FALLBACK` |
| Redis or OpenSearch down | Reads go to the database | Slower; no typo-tolerant search |
| Socket notify fails | Logged only; the database is already committed | The change shows on the next refresh |

---

## 4. Security

Every request passes these checks, in order. If one layer misses something,
the next one catches it.

```mermaid
flowchart LR
    R(("Request")) --> H["1 Headers<br/>and CORS"] --> RL["2 Rate<br/>limit"] --> AU["3 Authenticate<br/>JWT"] --> V["4 Validate<br/>input"] --> AZ["5 Authorize<br/>role + owner"] --> DB["6 Safe data<br/>access"] --> O["7 Safe output<br/>and logs"]
```

### Authentication: passwords and tokens

| | How |
| :--- | :--- |
| Passwords | **scrypt** (N 16384, r 8, p 1) with a random 16-byte salt per user; 12 to 256 characters; compared with `timingSafeEqual` (`core/security/password.js`) |
| Login transport | The browser encrypts the password with the server's RSA public key, on top of HTTPS |
| Access token | JWT **HS256**, 90 s by default. Algorithm pinned (`alg: none` is refused); issuer, audience and expiry checked (`core/security/jwt.js`) |
| Refresh token | `HttpOnly`, `SameSite=Strict` cookie on `Path=/api/auth`; stored **hashed** in PostgreSQL |
| Rotation | A refresh token works once; each refresh issues a new one |
| Reuse detection | An already-used refresh token presented again **revokes the whole session family** |
| Logout | Revokes the token in the database and deletes the cookie (same name and path as when it was set) |

### Authorization: a seller only ever sees their own data

- `requireAuth` / `requireRole` guards on GraphQL resolvers (`ADMIN`, `SELLER`).
- The **`sellerId` comes from the token**, never from the request. Every seller
  query is scoped by it.
- An ID sent by the client is **not proof of ownership**: quotes, shipments and
  labels are checked against the seller before use. This prevents IDOR
  (insecure direct object reference).
- Inactive users are refused, even with a valid token (HTTP and Socket.IO).
- Socket.IO: JWT on connect. A seller joins only their own `seller:<id>`
  room; `order:subscribe` checks the seller has an item in that order.
- Cache entries store their owner, which is checked on every read. S3 labels are
  served only through a 15-minute signed link after the ownership check.

### Validation and injection

- `validateReqBody` checks structure, required fields and types. It rejects
  the keys `__proto__`, `constructor` and `prototype` at any depth, to stop
  prototype pollution.
- `validateNewOrder` checks the business rules for orders. JSON bodies are
  limited to **100 kb**.
- SQL values are always **parameters** (`$1`, `$2`). Column names come from
  fixed lists, never from input.
- Mongo filters are **built from validated fields**, never from a client object
  (no `$gt` injection).
- Validation is not sanitization: HTML in a name is stored as text and made
  safe on output (React escapes it).
- Unexpected errors return a generic `500` with no stack trace; the details go
  to the logs with the correlation ID.

### The edge: webhooks, internal calls, limits, headers

```
signature = HMAC-SHA256(secret_of_that_carrier, timestamp + "." + rawBody)
|now - timestamp| > 300 s  →  401        compare with timingSafeEqual
```

- **One webhook secret per carrier** (`MOCK_EXPRESS_WEBHOOK_SECRET`,
  `SWIFT_POST_WEBHOOK_SECRET`). The carrier signs with it and the API
  verifies with it, so a leaked secret can only forge that one carrier.
- **Internal calls** carry `x-internal-key`, compared timing-safe.

| Route | Rate limit | Keyed by |
| :--- | :--- | :--- |
| `/auth` | 20 per 15 min | IP |
| `/graphql` | 120 per min | seller, else IP |
| `/webhooks` | 300 per min | IP |

Response headers (`core/security/web-security.js`):

- `Content-Security-Policy: default-src 'none'`
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Cache-Control: no-store`
- HSTS in production

CORS is answered only for `WEB_ORIGIN`; any other origin's preflight gets `403`.

### Secrets and configuration

| Where | How |
| :--- | :--- |
| Laptop | Docker secrets as files (`*_FILE`). `secrets/` and `*.env` are gitignored. `scripts/init-env.mjs` generates random values. |
| Start-up | Config is validated once, and every problem is listed. A short or missing secret stops the service before it serves anything. |
| Production | No `localhost` or compose defaults for database addresses, and **no static AWS keys** (the IAM task role is used). See `config-production.test.js` in each service. |
| AWS (planned) | SSM Parameter Store, referenced **by name** only. See [deploy/settings.md](deploy/settings.md). |
| Logs | Any field whose key matches `password`, `secret`, `token`, `cookie`, `api-key`, `signature` … is `[REDACTED]`. Request bodies and query strings are never logged. |

More detail: [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

---

## 5. Observability and debugging

### Three signals, three questions

| Signal | Question | How |
| :--- | :--- | :--- |
| **Logs** | What happened? | One JSON line per event, with `service`, `correlationId`, `traceId` and business IDs |
| **Metrics** | How is it doing overall? | Prometheus scrapes `/metrics` on every service; Grafana dashboard in [monitoring/](monitoring/) |
| **Traces** | Where did the time go? | OpenTelemetry → Jaeger: HTTP, SQL, Mongo, Redis and SQS spans across services |
| **Health** | Should this process get traffic? | `/health/live` and `/health/ready` |

### Following one request across services

```mermaid
flowchart LR
    B["Browser<br/>x-correlation-id"] --> A["API<br/>logs cid"]
    A -->|"body.correlationId<br/>attr traceparent"| Q[["SQS"]]
    Q --> W["Order worker<br/>logs same cid"]
    Q --> T["Tracking worker<br/>logs same cid"]
```

1. Each request takes a valid `x-correlation-id` header, or gets a new UUID.
   The ID is echoed in the response.
2. `AsyncLocalStorage` puts it on every log line; nobody passes it by hand.
3. It travels in the SQS message body. The trace context travels as a
   `traceparent` message attribute.
4. Workers read both **before** processing, so their logs share the API's IDs.

Search one ID → every line from every service that touched the request. The
`traceId` on the same lines opens the timed trace in Jaeger.

### A real debugging session (13 Dec 2026)

The full output is in [evidence/debug-session.txt](evidence/debug-session.txt).

| # | Step | What we saw |
| :--- | :--- | :--- |
| 1 | Break it | Stopped `tracking-worker`; bought a label with `x-correlation-id: debug-20261213T201147` |
| 2 | Symptom | History showed 2 events, `historySource: ORDER_FALLBACK`. Both `/health` endpoints still said healthy |
| 3 | Queue | Tracking queue: 0 visible, **2 not visible**: messages taken, never finished |
| 4 | Logs by ID | `api` and `shiphub-worker` had the ID; `tracking-worker` had **0 lines**. That's where the gap is |
| 5 | Fix | Started `tracking-worker`. Nothing at first: the messages stay invisible for 120 s |
| 6 | Recovered | After about 2 min: 4 rows stored, status `IN_TRANSIT`, source `TRACKING_SERVICE`. Nothing lost |

**Lesson: "healthy" was a lie, so health was split in two.**

| Endpoint | Question | Calls dependencies? | Used by |
| :--- | :--- | :--- | :--- |
| `/health/live` | Is the process up? | No, never | Container restart (Docker, ECS) |
| `/health/ready` | Can it serve now? | Yes: PostgreSQL, MongoDB and SQS are required (`503`); Redis is optional (`degraded`) | Load balancer |
| `/health` | Same as ready | Yes | People, smoke tests |

Liveness never calls a dependency. If it did, an SQS outage would restart every
container again and again.

### How to debug a problem

1. **Get the correlation ID** from the response header, or the user's request.
2. **Search the logs** for it in every service:
   `docker compose logs | grep <id>`, or CloudWatch Logs Insights in AWS.
   The service with no lines is where it stopped.
3. **Check the queues**: visible = waiting, not visible = in progress or
   crashed mid-way, DLQ = failed many times.
4. **Open the trace** (`traceId`) in Jaeger to see which step was slow or failed.
5. **Check `/health/ready`** of each service to see which dependency is down.
6. **Fix, then redrive** the DLQ if needed. This is safe because consumers
   are idempotent.

### Alarms and SLOs

| Alarm (CloudWatch → SNS e-mail) | When |
| :--- | :--- |
| Tracking queue depth | > 50 for 5 min |
| Oldest message age | > 300 s for 5 min |
| Either DLQ not empty | > 0 for 1 min |

The alarms are defined in [infra/cloudwatch/alarms.yml](infra/cloudwatch/alarms.yml).
They were tested with a drill that goes to ALARM and back to OK
([evidence/alarm-drill.txt](evidence/alarm-drill.txt)).

| SLO (rolling 28 days) | Target |
| :--- | :--- |
| API answers without a `5xx` | 99.5% (about 3 h 22 min error budget) |
| Tracking events stored | 99% |

The SLO rules are in [monitoring/prometheus/rules/slo.yml](monitoring/prometheus/rules/slo.yml).

---

## 6. Tests and deployment

### Tests and CI

Every push and pull request runs GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)):

```mermaid
flowchart LR
    I["Install"] --> L["Lint<br/>4 apps"] --> D["Deploy plan<br/>check"] --> U["Unit<br/>tests"] --> S["Start full<br/>Docker stack"] --> E["Carrier and<br/>E2E tests"] --> B["Build<br/>web app"]
```

| Suite | Command |
| :--- | :--- |
| API unit tests | `npm test --prefix shiphub-api` |
| Tracking unit + cross-service contract | `npm test --prefix shiphub-tracking` |
| Carrier, including failure injection | `npm test --prefix shiphub-carrier` |
| End-to-end, against a separate compose project | `npm run test:stack && npm run test:e2e` |
| Deployment plan, offline | `npm run deploy:check` |

### Deployment to AWS (planned)

ECS on Fargate. The reasons and cost are in
[ADR 003](docs/adr/003-platform-ecs-fargate.md); the runbook is in
[deploy/README.md](deploy/README.md).

```mermaid
flowchart LR
    CI["CI green<br/>on main"] --> O["OIDC login<br/>no stored keys"] --> BI["Build once<br/>tag = commit SHA"] --> MI["Run migrations<br/>once"] --> RO["Roll out<br/>old tasks keep serving"]
    RO -->|"new tasks healthy"| OK(["Done"])
    RO -->|"new tasks unhealthy"| RB(["Circuit breaker<br/>rolls back"])
```

- 9 task definitions: 3 services, 3 workers and 3 migrations.
- Each task has **two IAM roles**: the execution role (pull, secrets, logs) and
  a task role with only the calls that code makes.
- Secrets are referenced by SSM name. Logs go to CloudWatch, one group per
  container.

---

## Decisions and more detail

| Topic | Document |
| :--- | :--- |
| Why OpenSearch for name search | [ADR 0002](docs/adr/0002-seller-order-search.md) (replaces [ADR 0001](docs/adr/0001-no-opensearch-in-production.md)) |
| Why ECS on Fargate, and cost | [ADR 003](docs/adr/003-platform-ecs-fargate.md) |
| Deployment plan, settings, open decisions | [deploy/](deploy/README.md) |
| API reference | [docs/api.md](docs/api.md) |
| Security review | [SECURITY_REVIEW.md](SECURITY_REVIEW.md) |
| How to run it | [README.md](README.md) |
