// Rebuilds order_status_view (one row per item) from the orders collection.
// Safe to re-run: the projector never overwrites a row with an older event.
// docker compose exec shiphub-worker node scripts/backfill-order-status-view.js
import { connectToMongoDb, disconnectFromMongodb } from '../config/mongodb.js';
import { Order } from '../models/mongoose-models/order-model.js';
import { project } from '../models/read-models/itemStatusViewProjector.js';

await connectToMongoDb();
let orders = 0, applied = 0, skipped = 0;

for await (const order of Order.find().lean().cursor()) {
    const r = await project({
        type: 'OrderCreated',
        occurredAt: order.createdAt,
        orderId: order.id,
        items: order.items.map((i) => ({ itemId: i.item_id, sellerId: i.sellerId, name: i.name, status: i.status })),
    });
    orders++; applied += r.applied; skipped += r.skipped;
}

console.log(JSON.stringify({ orders, applied, skipped }));
await disconnectFromMongodb();