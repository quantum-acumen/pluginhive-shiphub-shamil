// Creates the OpenSearch "orders" index (if missing) and fills it by replaying
// the order events from the source of truth:
//   OrderCreated          from every order in MongoDB
//   ShipmentStatusChanged from every shipment in Postgres
// Same merge as live events (newest status wins), so it is safe to run again
// and never overwrites fresher data.
import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { connectToPostgres, disconnectFromPostgres, postgresPool } from '../src/core/config/postgres.js';
import { Order } from '../src/modules/orders/models/order.model.js';
import { mapShipmentStatusToItemStatus } from '../src/modules/orders/item-status.js';
import { ensureOrdersIndex, isSearchEnabled, osRequest } from '../src/core/clients/opensearch.js';
import { indexOrderEvent } from '../src/modules/orders/search/order-search.service.js';

if (!isSearchEnabled()) {
    console.log('OPENSEARCH_URL not set: skipping order search rebuild');
    process.exit(0);
}

await Promise.all([connectToMongoDb(), connectToPostgres()]);
await osRequest('GET', '/_cluster/health?wait_for_status=yellow&timeout=30s', undefined, { timeoutMs: 35000 });
const created = await ensureOrdersIndex();
const quiet = { recordMetric: false };

let orders = 0;
for await (const order of Order.find().lean().cursor()) {
    await indexOrderEvent({
        type: 'OrderCreated',
        occurredAt: order.createdAt,
        orderId: order.id,
        customer: order.customer,
        priority: order.priority,
        channel: order.channel,
        createdAt: order.createdAt,
        items: order.items.map((i) => ({
            itemId: i.item_id, sellerId: String(i.sellerId), name: i.name, status: i.status,
        })),
    }, undefined, quiet);
    orders++;
}

let shipments = 0;
const { rows } = await postgresPool.query(
    `SELECT id, order_id, item_id, seller_id, status, carrier_code, tracking_number, updated_at
     FROM shipments WHERE order_id IS NOT NULL ORDER BY updated_at`,
);
for (const s of rows) {
    await indexOrderEvent({
        type: 'ShipmentStatusChanged',
        occurredAt: s.updated_at,
        orderId: s.order_id,
        itemId: s.item_id,
        sellerId: String(s.seller_id),
        shipmentId: String(s.id),
        shipmentStatus: s.status,
        itemStatus: mapShipmentStatusToItemStatus(s.status),
        carrier: s.carrier_code,
        trackingNumber: s.tracking_number,
    }, undefined, quiet);
    shipments++;
}

await osRequest('POST', '/orders/_refresh');
const { body } = await osRequest('GET', '/orders/_count');
console.log(JSON.stringify({ indexCreated: created, ordersReplayed: orders, shipmentEventsReplayed: shipments, documents: body.count }));

await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
