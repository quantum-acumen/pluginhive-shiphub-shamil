
FROM node:22-alpine

WORKDIR /app

# Install dependencies first for better Docker layer caching
COPY package*.json ./

RUN npm ci --omit=dev

# Copy application source and migrations
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations

ENV NODE_ENV=production

EXPOSE 4000

CMD ["npm", "run", "api"]
