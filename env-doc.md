## Environment Variables

### 1. Frontend (`shiphub-web/.env`)

Create a `.env` file inside `shiphub-web/` (based on `.env.example`):

| Variable | Required | Description | Default / Example |
| :--- | :---: | :--- | :--- |
| `VITE_API_URL` | Yes | Base URL or proxy path used by the frontend to reach the backend API. | `/api` |

---

### 2. Backend (`shiphub-api/.env`)

Create a `.env` file inside `shiphub-api/` for local development, or configure via `docker-compose.yml` for containerized runs.

#### Server & Application
| Variable | Required | Description | Local Example | Docker Example |
| :--- | :---: | :--- | :--- | :--- |
| `PORT` | Yes | Port on which the backend HTTP/GraphQL server listens. | `3000` | `3000` |
| `LOG_LEVEL` | No | Logging verbosity (`debug`, `info`, `warn`, `error`). | `debug` | `debug` |
| `API_URL` | Yes | Public base URL of the backend API server. | `http://localhost:3000` | `http://localhost:3000` |
| `SHUTDOWN_GRACE_MS` | No | Graceful shutdown timeout in milliseconds. | `8000` | `8000` |

#### Authentication & Secrets
| Variable | Required | Description | Local Example | Docker Example |
| :--- | :---: | :--- | :--- | :--- |
| `JWT_SECRET` | Yes | Secret key or file path used to sign and verify JWTs. | `your_local_jwt_secret` | `/run/secrets/jwt_secret` |

#### PostgreSQL Database
| Variable | Required | Description | Local Example | Docker Example |
| :--- | :---: | :--- | :--- | :--- |
| `PGHOST` | Yes | PostgreSQL server hostname. | `localhost` | `postgres` |
| `PGPORT` | Yes | PostgreSQL server port. | `5434` | `5432` |
| `PGDATABASE` | Yes | PostgreSQL database name. | `shiphub` | `shiphub` |
| `PG_ROOT_USER` | Yes | PostgreSQL database username. | `shiphub` | `shiphub` |
| `PG_ROOT_PASS` | Conditional* | PostgreSQL password (used when running locally without secret files). | `password123` | — |
| `PG_ROOT_PASS_FILE` | Conditional* | Path to Docker secret file containing the PostgreSQL password. | — | `/run/secrets/pg_root_pass` |

#### MongoDB Database
| Variable | Required | Description | Local Example | Docker Example |
| :--- | :---: | :--- | :--- | :--- |
| `MONGO_HOST` | Yes | MongoDB server hostname. | `localhost` | `mongo` |
| `MONGO_PORT` | Yes | MongoDB server port. | `27018` | `27017` |
| `MONGO_DB` | Yes | MongoDB database name. | `shiphub` | `shiphub` |
| `MONGO_ROOT_USER` | Yes | MongoDB root username. | `admin` | `admin` |
| `MONGO_ROOT_PASS` | Conditional* | MongoDB password (used when running locally without secret files). | `password123` | — |
| `MONGO_ROOT_PASS_FILE` | Conditional* | Path to Docker secret file containing the MongoDB password. | — | `/run/secrets/mongo_root_pass` |

> **\*Note on Secrets:** Provide either the direct password variables (`PG_ROOT_PASS`, `MONGO_ROOT_PASS`) for local development **or** the `*_FILE` paths (`/run/secrets/...`) when running with Docker Secrets. Never commit real credentials or `.env` files to version control.
