// Public API of the shipments module. Other code imports shipments only from here.
// Shipments owns booking (label purchase), carrier webhooks, tracking and the
// tracking-result worker, shipment search and shipment labels. It pushes
// status changes to order items through the orders module's public API.
import { readFileSync } from 'node:fs';

// GraphQL and HTTP
export { shipmentResolvers } from './shipment.resolver.js';
export { default as carrierWebhookRouter } from './webhooks/carrier-webhook.routes.js';

// Tracking-result worker (worker.js)
export { startTrackingResultWorker } from './tracking/tracking-result.worker.js';
export { getTrackingResultQueueAttributes } from './tracking/tracking-result.queue.js';

// Shipment reads for sellers and GraphQL loaders
export {
    findShipmentsByItemIds,
    findShipmentsByIdsForSeller,
    findShipmentsForSeller,
} from './shipment.repository.js';
export { searchShipments } from './search/shipment-search.service.js';

// GraphQL schema: this module's types and its Query/Mutation fields
export const shipmentTypeDefs = readFileSync(new URL('./shipment.graphql', import.meta.url), 'utf8');
