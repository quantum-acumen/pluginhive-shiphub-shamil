# Stage 1: Shared dependencies and core app code
FROM node:22-alpine AS base
WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm install --omit=dev --maxsockets=5 \
    --fetch-retries=5 \
    --fetch-retry-mintimeout=20000 \
    --fetch-retry-maxtimeout=120000 \
    --fetch-timeout=300000

COPY src ./src

# AWS RDS CA bundle: PostgreSQL TLS verifies the server certificate against it
# (PGSSLMODE=verify-full, PGSSLROOTCERT=/app/certs/rds-global-bundle.pem in the task definition).
RUN mkdir -p /app/certs
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem

# Stage 2: Runtime for API & Worker (no migrations folder needed)
FROM base AS runtime
ENV NODE_ENV=production
EXPOSE 3001
CMD ["npm", "run", "start:api"]

# Stage 3: Migrate target (adds migrations folder & migration command)
FROM base AS migrate
COPY migrations ./migrations
COPY scripts ./scripts
CMD ["sh", "-c", "npm run db:migrate-pg && npm run db:seed"]
