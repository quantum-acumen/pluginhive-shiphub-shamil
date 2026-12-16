import { Order } from '../mongoose-models/order-model.js';
import { project } from './orderStatusViewProjector.js';

export async function rebuildOrderStatusView() {
    let orders = 0, applied = 0, skipped = 0;
    for await (const order of Order.find().lean().cursor()) {
        const r = await project({
            type: 'OrderCreated',
            occurredAt: order.updatedAt ?? order.createdAt,
            orderId: order.id,
            customer: order.customer,
            priority: order.priority,
            channel: order.channel,
            createdAt: order.createdAt,
            items: order.items.map((i) => ({
                itemId: i.item_id, sellerId: String(i.sellerId), name: i.name, status: i.status,
            })),
        });
        orders++; applied += r.applied; skipped += r.skipped;
    }
    return { orders, applied, skipped };
}
