# 1. Shared Base
FROM node:22-alpine AS base
WORKDIR /app
EXPOSE 3000
COPY package.json package-lock.json ./

# 2. Development Stage (Used by docker-compose locally)
FROM base AS dev
RUN npm ci
COPY . .
CMD ["npm", "run", "dev"]

# 3. Production Stage (Default final stage for CI/CD & deployment)
FROM base AS prod
ENV NODE_ENV=production
# AWS RDS CA bundle: PostgreSQL TLS verifies the server certificate against it
# (PGSSLMODE=verify-full, PGSSLROOTCERT=/app/certs/rds-global-bundle.pem in the task definition).
RUN mkdir -p /app/certs
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/certs/rds-global-bundle.pem
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node . .
USER node
CMD ["node", "--import", "./src/instrumentation.js", "src/server.js"]
