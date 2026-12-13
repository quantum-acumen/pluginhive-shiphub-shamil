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

   Create a `secrets/` directory in the project root with your database passwords (minimum 8 characters, no trailing newline):

   ```bash
   mkdir -p secrets
   printf 'your_pg_password' > secrets/pg_root_pass
   printf 'your_mongo_password' > secrets/mongo_root_pass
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
