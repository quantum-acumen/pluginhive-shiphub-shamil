import { Order } from '../mongoose-models/order-model.js';
import { project } from './orderStatusViewProjector.js';

const toPickupSnapshot = (p) => (p ? {
    id: p.id, pickup_label: p.pickup_label, city: p.city, address: p.address, pincode: p.pincode,
} : null);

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
                itemId: i.item_id, sellerId: String(i.sellerId), name: i.name, type: i.type, status: i.status,
                pickUpAdress: toPickupSnapshot(i.pickUpAdress),
            })),
        });
        orders++; applied += r.applied; skipped += r.skipped;
    }
    return { orders, applied, skipped };
}
