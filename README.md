# ShipHub

ShipHub lets sellers create orders, buy shipping labels from carriers and follow each parcel's tracking.
Six Node.js services (api, api-worker, tracking-api, tracking-worker, carrier, carrier-worker) with
PostgreSQL, MongoDB and SQS; on AWS they run on ECS Fargate in ap-southeast-2.

## Start here

| You want to | Read |
|---|---|
| Run it on your laptop | [Quick Start](#quick-start) below |
| Know what runs where on AWS | [deploy/README.md](deploy/README.md) |
| Respond to an alarm or an outage | [docs/RUNBOOK.md](docs/RUNBOOK.md): the first five minutes, then the alarm's own section |
| Start, deploy, roll back, rotate a secret, tear down | [docs/RECIPES.md](docs/RECIPES.md) (with durations) |
| Know what is ready for real users and what is not | [docs/PRODUCTION-READINESS.md](docs/PRODUCTION-READINESS.md) |
| Find a setting or secret's name | [deploy/settings.md](deploy/settings.md) (names only; values live in SSM) |
| Understand a design decision | [docs/adr/](docs/adr/) |

Before you open a pull request: `npm run lint`, `npm run deploy:check`, `npm run deploy:check:test` and `npm run docs:check`
(CI runs them too). Never commit a secret, an `.env` file or an account ID.

### Why adding CQRS worth

Before the implimentation of CQRS i were aggregating mongodb to get the items by seller inside the Order model, its almost taking 1s (showed by opentelamtry). When i made the dashboard fetch to  direct read ItemStatusView it the latency almost down to 100ms. Also the ItemViewShape is easly matches my need. Instead of get dashboard/summary -> query sellerItemSummary, that only read from itemStatusView.

### tracing result
`mehere@LAPTOP-GMBC4TRO:~/projects/shiphub-capstone$ docker compose exec api node -e "fetch('http://localhost:3000/metrics').then(r=>r.text()).then(t=>console.log(t.split('\n').filter(l=>l.includes('projection')).join('\n')))"
# HELP shiphub_projection_lag_seconds Lag of the last event applied to a read model, in seconds
# TYPE shiphub_projection_lag_seconds gauge
shiphub_projection_lag_seconds{projection="order_status_view",service="shiphub-api"} 3.026
# HELP shiphub_projection_lag_duration_seconds Distribution of projection lag, in seconds
# TYPE shiphub_projection_lag_duration_seconds histogram
shiphub_projection_lag_duration_seconds_bucket{le="0.05",service="shiphub-api",projection="order_status_view"} 0
shiphub_projection_lag_duration_seconds_bucket{le="0.1",service="shiphub-api",projection="order_status_view"} 0
shiphub_projection_lag_duration_seconds_bucket{le="0.25",service="shiphub-api",projection="order_status_view"} 0
shiphub_projection_lag_duration_seconds_bucket{le="0.5",service="shiphub-api",projection="order_status_view"} 0
shiphub_projection_lag_duration_seconds_bucket{le="1",service="shiphub-api",projection="order_status_view"} 0
shiphub_projection_lag_duration_seconds_bucket{le="2.5",service="shiphub-api",projection="order_status_view"} 0
shiphub_projection_lag_duration_seconds_bucket{le="5",service="shiphub-api",projection="order_status_view"} 3
shiphub_projection_lag_duration_seconds_bucket{le="10",service="shiphub-api",projection="order_status_view"} 3
shiphub_projection_lag_duration_seconds_bucket{le="30",service="shiphub-api",projection="order_status_view"} 3
shiphub_projection_lag_duration_seconds_bucket{le="60",service="shiphub-api",projection="order_status_view"} 3
shiphub_projection_lag_duration_seconds_bucket{le="120",service="shiphub-api",projection="order_status_view"} 3
shiphub_projection_lag_duration_seconds_bucket{le="+Inf",service="shiphub-api",projection="order_status_view"} 3
shiphub_projection_lag_duration_seconds_sum{service="shiphub-api",projection="order_status_view"} 9.469
shiphub_projection_lag_duration_seconds_count{service="shiphub-api",projection="order_status_view"} 3
# HELP shiphub_projection_events_total Events handled by a projection, by outcome
# TYPE shiphub_projection_events_total counter
shiphub_projection_events_total{projection="order_status_view",event_type="OrderCreated",outcome="applied",service="shiphub-api"} 3
mehere@LAPTOP-GMBC4TRO:~/projects/shiphub-capstone$`

**ShipHub** — Order, seller, and shipment management platform built with Node.js, Express, GraphQL, React, PostgreSQL, and MongoDB.

### Prerequisites

- Docker & Docker Compose (ensure Docker is running)

### Quick Start

1. **Clone the repository:**

   ```bash
   git clone https://github.com
   cd plugin-hive-training
   ```

2. **Create Docker secret files:**

   Run the setup script. It creates a `secrets/` directory in the project root with one file per secret (no trailing newline):

   ```bash
   npm run setup
   ```

   | File | Contents |
   |---|---|
   | `pg_root_pass` | Postgres root password (min. 8 characters) |
   | `mongo_root_pass` | MongoDB root password (min. 8 characters) |
   | `jwt_secret` | Secret used to sign JWTs |
   | `mock_express_api_key` | API key for the MockExpress carrier |
   | `swift_post_api_key` | API key for the SwiftPost carrier |
   | `mock_express_webhook_secret` | Webhook signing secret for MockExpress |
   | `swift_post_webhook_secret` | Webhook signing secret for SwiftPost |
   | `aws_access_key` | AWS access key ID (LocalStack accepts any value) |
   | `aws_secret_key` | AWS secret access key |
   | `auth_private_key_b64` | RSA private key (PEM, **base64-encoded**) used to decrypt login passwords |

   **About `auth_private_key_b64`:** the browser encrypts passwords with the matching public key (served at `GET /auth/public-key`), and the API decrypts them with this private key. Only the private key is stored; the public key is derived from it at runtime. To generate or rotate it manually:

   ```bash
   node -e "const {generateKeyPairSync}=require('crypto');const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});process.stdout.write(Buffer.from(privateKey).toString('base64'))" > secrets/auth_private_key_b64
   ```


3. **Start the application:**

   ```bash
    npm run dev
   # or directly with Docker Compose:
   docker compose up -d --build
   ```

   This starts PostgreSQL and MongoDB, runs database migrations and seeders, and launches the API, worker, carrier, tracking and Web containers.

4. **Access the app:**
   - **Web:** http://localhost:5173
   - **API Health:** http://localhost:3000/health (readiness: `503` if Postgres, Mongo or SQS is down; liveness at `/health/live`)
   - **GraphQL:** http://localhost:3000/graphql

### Services and ports

| Service | Port (host → container) | Purpose |
| :--- | :--- | :--- |
| `web` | `5173 → 5173` | React app |
| `api` | `3000 → 3000` | REST, GraphQL, carrier webhooks, Socket.IO |
| `shiphub-worker` | none | Reads `SHIPMENT_WEBHOOK_QUEUE_URL`, updates shipments and items |
| `tracking-api` | **not published** (`3001` on the compose network only) | Tracking Service read API, called by `api` |
| `tracking-worker` | none | Reads `SHIPMENT_TRACKING_QUEUE_URL`, stores tracking history |
| `tracking-migrate` | none | Creates the `shiphub_tracking` database tables, then exits |
| `shiphub-carrier` | `4000 → 4000` | Mock carriers (Mock Express, Swift Post) |
| `shiphub-carrier-worker` | none | Sends carrier webhooks |
| `postgres` | `5434 → 5432` | `shiphub`, `shiphub_tracking`, `mock_carrier` databases |
| `mongo` | `27018 → 27017` | Orders and items |

### Tracking Service (`shiphub-tracking`)

Owns shipment tracking history in its own database (`shiphub_tracking`).

- **Write path:** the API publishes every tracking event to `SHIPMENT_TRACKING_QUEUE_URL`;
  `tracking-worker` stores it (idempotent on `eventId`).
- **Read path:** GraphQL `shipmentTracking` in the API calls
  `GET http://tracking-api:3001/internal/v1/shipments/:shipmentId/tracking` with `x-internal-key`.
  If the call times out (`TRACKING_SERVICE_TIMEOUT_MS`) or fails, the API returns its own copy and
  sets `historySource: ORDER_FALLBACK`.
- **Health:** `docker compose exec tracking-api wget -qO- http://127.0.0.1:3001/health`
  (port 3001 is internal only).
- **Docs:** [service boundaries](shiphub-tracking/docs/architecture/service-boundaries.md),
  [trade-offs](shiphub-tracking/docs/architecture/trade-offs.md),
  [event contract](shiphub-tracking/docs/contracts/tracking-events-v1.md).

### Secrets & Environment Configuration

Database credentials are mounted into containers via Docker secrets at `/run/secrets/*`:

| Secret File | Mounted Path | Purpose |
| :--- | :--- | :--- |
| `secrets/pg_root_pass` | `/run/secrets/pg_root_pass` | PostgreSQL root password (`PG_ROOT_PASS_FILE`) |
| `secrets/mongo_root_pass` | `/run/secrets/mongo_root_pass` | MongoDB root password (`MONGO_ROOT_PASS_FILE`) |

Queues and carrier settings go in `env/<env>.env` (see `env/development.env.example`):

| Variable | Service | Purpose |
| :--- | :--- | :--- |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | api, tracking | AWS access (never commit real keys) |
| `SHIPMENT_WEBHOOK_QUEUE_URL` | api | Queue for carrier events, read by the API worker |
| `SHIPMENT_TRACKING_QUEUE_URL` | api, tracking | Queue for carrier events, read by shiphub-tracking |
| `SHIPMENT_WEBHOOK_CONCURRENCY` | api worker | Parallel queue consumers (default 3) |
| `INTERNAL_API_KEY` | api, tracking | Shared key for internal HTTP calls (`x-internal-key`): worker → API socket updates, API → `tracking-api` reads |
| `TRACKING_SERVICE_URL` | api | Tracking Service base URL (default `http://tracking-api:3001`) |
| `TRACKING_SERVICE_TIMEOUT_MS` | api | Timeout for the history read before falling back (default `1500`) |
| `TRACKING_DATABASE` | tracking | Tracking Service database name (default `shiphub_tracking`) |
| `TRACKING_WORKER_CONCURRENCY` | tracking worker | Parallel queue consumers (default 3) |
| `S3_SHIPMENT_LABELS_BUCKET` | api | Private bucket for labels and manifests |
| `CARRIER_TIMEOUT_MS`, `CARRIER_BREAKER_THRESHOLD`, `CARRIER_BREAKER_COOLDOWN_MS` | api | Carrier call timeout and circuit breaker |
| `CARRIER_FAIL_RATE` | carrier | 0–1; share of carrier API calls that fail with 503 (testing only) |

Event flow, failure modes, the DLQ for each queue, S3 bucket privacy and IAM permissions: [docs/architecture/events.md](docs/architecture/events.md).

Operations: [health checks](docs/architecture/health.md) (`/health/live`, `/health/ready`), [CloudWatch alarms and SLOs](docs/architecture/alerting.md), [caching](docs/architecture/caching.md), [metrics](docs/architecture/metrics.md), [tracing](docs/architecture/tracing.md).

### Useful Commands

- `docker compose up -d --build` — Build and start all services
- `docker compose down` — Stop all containers
- `docker compose down -v` — Stop containers and reset database volumes
- `docker compose logs -f api` — View live backend API logs
- `docker compose logs -f tracking-worker tracking-api` — View Tracking Service logs
- `npm run test:stack && npm run test:cross-service` — Run the cross-service e2e against the Docker stack
