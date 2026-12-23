// Public API of the carriers module. Other code imports carriers only from here.
// Carriers owns everything carrier-specific: the HTTP adapters and circuit
// breakers, the carrier status vocabulary, webhook secrets and payload formats, rate
// shopping and its cache, shipping quotes, and enabling/disabling carriers.
import { readFileSync } from 'node:fs';

// GraphQL and HTTP
export { carrierResolvers } from './carrier.resolver.js';
export { default as carrierAdminRouter } from './admin/carrier-admin.routes.js';

// Carrier adapters (book, track, rates), webhook signatures and normalization
export { ADAPTERS } from './client/index.js';
export { normalizeCarrierWebhook } from './client/adapters/webhook-adapter.js';
export { verifyCarrierSignature } from './verify-carrier-signature.middleware.js';

// Carrier status vocabulary
export { CARRIER_STATUSES } from './carrier-status.js';

// Shipping quotes
export { mapQuote } from './rates/map-quote.js';

// GraphQL schema: this module's types and its Query/Mutation fields
export const carrierTypeDefs = readFileSync(new URL('./carrier.graphql', import.meta.url), 'utf8');
