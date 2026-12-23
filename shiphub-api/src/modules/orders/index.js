// Public API of the orders module. Other code imports orders only from here.
// The orders module is the only code that reads or writes the orders
// collection and the order_status_view read model.
import { readFileSync } from 'node:fs';

// GraphQL and sockets
export { orderResolvers } from './order.resolver.js';
export { registerItemHandlers, orderRoom } from './order-items.socket.js';
export { handleItemUpdatedEvent } from './order-items.controller.js';

// Order-item statuses
export { ITEM_STATUS, mapShipmentStatusToItemStatus } from './item-status.js';

// Order items, as seen by shipments and sellers
export {
    findOrderItemNames,
    findOrderItemForSeller,
    syncOrderItemShipmentStatus,
} from './order.repository.js';

// Read model (order_status_view) and search
export { projectOrderStatus } from './read-model/order-status-projection.service.js';
export { summaryForSeller, findSellerItemsPage } from './read-model/orderStatusView.queries.js';
export { findSellerItemMatches } from './search/order-search.service.js';

// GraphQL schema: this module's types and its Query/Mutation fields
export const orderTypeDefs = readFileSync(new URL('./order.graphql', import.meta.url), 'utf8');
