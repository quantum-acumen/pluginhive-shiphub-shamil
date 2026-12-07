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

   This starts PostgreSQL and MongoDB, runs database migrations and seeders, and launches the API and Web containers.

4. **Access the app:**
   - **Web:** http://localhost:5173
   - **API Health:** http://localhost:3000/health
   - **GraphQL:** http://localhost:3000/graphql

### Secrets & Environment Configuration

Database credentials are mounted into containers via Docker secrets at `/run/secrets/*`:

| Secret File | Mounted Path | Purpose |
| :--- | :--- | :--- |
| `secrets/pg_root_pass` | `/run/secrets/pg_root_pass` | PostgreSQL root password (`PG_ROOT_PASS_FILE`) |
| `secrets/mongo_root_pass` | `/run/secrets/mongo_root_pass` | MongoDB root password (`MONGO_ROOT_PASS_FILE`) |

### Useful Commands

- `docker compose up -d --build` — Build and start all services
- `docker compose down` — Stop all containers
- `docker compose down -v` — Stop containers and reset database volumes
- `docker compose logs -f api` — View live backend API logs
