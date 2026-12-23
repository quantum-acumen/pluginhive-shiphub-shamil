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
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node . .
USER node
CMD ["node", "--import", "./src/instrumentation.js", "src/server.js"]
