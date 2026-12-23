
FROM node:22-alpine

WORKDIR /app

# Install dependencies first for better Docker layer caching
COPY package*.json ./

RUN npm ci --omit=dev

# Copy application source and migrations
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations

# AWS RDS CA bundle: PostgreSQL TLS verifies the server certificate against it
# (PGSSLMODE=verify-full, PGSSLROOTCERT=/app/certs/rds-global-bundle.pem in the task definition).
RUN mkdir -p /app/certs
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem

ENV NODE_ENV=production

EXPOSE 4000

CMD ["npm", "run", "api"]
