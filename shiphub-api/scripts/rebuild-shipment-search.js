// Creates the OpenSearch "shipments" index (if missing) and loads every
// shipment from Postgres into it. Shipments created before customer/item_name
// were stored (migration 008) get them from the order in Mongo, saved back to
// Postgres once.
// Safe to run again: documents are keyed by shipment ID and merged with the
// same updatedAt guard as live writes, so nothing is duplicated and newer data
// is never overwritten.
import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { connectToPostgres, disconnectFromPostgres, postgresPool } from '../src/core/config/postgres.js';
import { Order } from '../src/modules/orders/models/order.model.js';
import { SHIPMENTS_INDEX, ensureShipmentsIndex, isSearchEnabled, osRequest } from '../src/core/clients/opensearch.js';
import { toSearchDoc, upsertBody } from '../src/modules/shipments/search/shipment-search.service.js';

const BATCH = 500;

async function waitForOpenSearch(tries = 30) {
    for (let i = 1; i <= tries; i++) {
        try {
            await osRequest('GET', '/_cluster/health?wait_for_status=yellow&timeout=5s');
            return;
        } catch (error) {
            if (i === tries) throw error;
            await new Promise((r) => setTimeout(r, 2000));
        }
    }
}

if (!isSearchEnabled()) {
    console.log('OPENSEARCH_URL not set: skipping shipment search rebuild');
    process.exit(0);
}

await Promise.all([connectToMongoDb(), connectToPostgres()]);
await waitForOpenSearch();
const created = await ensureShipmentsIndex();

let lastId = '00000000-0000-0000-0000-000000000000';
let indexed = 0;
let stale = 0;
let backfilled = 0;

for (;;) {
    const { rows } = await postgresPool.query(
        `SELECT id, shipment_reference, order_id, item_id, seller_id, carrier_code,
                tracking_number, status, carrier_status, customer, item_name,
                created_at, updated_at
         FROM shipments WHERE id > $1 ORDER BY id LIMIT $2`,
        [lastId, BATCH],
    );
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1].id;

    // Backfill names missing on shipments created before migration 008.
    const missing = rows.filter((r) => r.order_id && (!r.customer || !r.item_name));
    if (missing.length) {
        const orderIds = [...new Set(missing.map((r) => r.order_id))];
        const orders = await Order.find({ id: { $in: orderIds } }, { id: 1, customer: 1, items: 1 }).lean();
        const orderById = new Map(orders.map((o) => [o.id, o]));
        for (const r of missing) {
            const order = orderById.get(r.order_id);
            if (!order) continue;
            const item = order.items?.find((i) => String(i.item_id) === String(r.item_id));
            r.customer ??= order.customer ?? null;
            r.item_name ??= item?.name ?? null;
            // updated_at untouched: this fills in a copy, it is not a shipment change.
            await postgresPool.query(
                'UPDATE shipments SET customer = $2, item_name = $3 WHERE id = $1',
                [r.id, r.customer, r.item_name],
            );
            backfilled++;
        }
    }

    const lines = [];
    for (const r of rows) {
        const doc = toSearchDoc({
            id: r.id, 
            shipmentReference: r.shipment_reference, 
            orderId: r.order_id, 
            itemId: r.item_id,
            sellerId: r.seller_id, 
            carrierCode: r.carrier_code, 
            trackingNumber: r.tracking_number,
            status: r.status, 
            carrierStatus: r.carrier_status,
            customer: r.customer,
            itemName: r.item_name,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
        });
        lines.push(JSON.stringify({ update: { _index: SHIPMENTS_INDEX, _id: doc.shipmentId, retry_on_conflict: 3 } }));
        lines.push(JSON.stringify(upsertBody(doc)));
    }

    const { body } = await osRequest('POST', '/_bulk?refresh=false', `${lines.join('\n')}\n`);
    for (const { update: result } of body.items) {
        if (result.result === 'noop') stale++;
        else if (result.error) throw new Error(`Bulk index failed for ${result._id}: ${result.error.reason}`);
        else indexed++;
    }
}

await osRequest('POST', `/${SHIPMENTS_INDEX}/_refresh`);
console.log(JSON.stringify({ indexCreated: created, indexed, alreadyNewer: stale, namesBackfilled: backfilled }));
await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
