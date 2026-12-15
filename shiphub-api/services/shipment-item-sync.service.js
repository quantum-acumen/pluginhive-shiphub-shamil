import { mapShipmentStatusToItemStatus } from '../constants/item-status.js';
import { syncOrderItemShipmentStatus } from '../repositories/order.repository.js';
import { projectOrderStatus } from './order-status-projection.service.js';
import { notifyItemUpdated } from './notify-api-socket.worker.service.js';

/**
 * Pushes a shipment's current status to its order item (rigid item status)
 * and notifies the seller's live view. Shared by the webhook worker and the
 * on-demand tracking refresh. Safe to repeat.
 */
export async function syncItemFromShipment(shipment, { notify = true } = {}) {
    const itemStatus = mapShipmentStatusToItemStatus(shipment.status);

    // BOOKING / UNKNOWN / FAILED never change the item.
    if (!itemStatus) return null;

    const synced = await syncOrderItemShipmentStatus({
        orderId: shipment.orderId,
        itemId: shipment.itemId,
        sellerId: shipment.sellerId,
        itemStatus,
    });

     await projectOrderStatus({
        type: 'ShipmentStatusChanged',
        occurredAt: shipment.updatedAt ?? shipment.lastTrackedAt ?? new Date(),
        orderId: shipment.orderId,
        itemId: shipment.itemId,
        sellerId: String(shipment.sellerId),
        shipmentId: shipment.shipmentId ?? shipment.reference ?? String(shipment.id),
        shipmentStatus: shipment.status,
        itemStatus: synced?.itemStatus ?? itemStatus ?? null,
        carrier: shipment.carrierCode ?? null,
        trackingNumber: shipment.trackingNumber ?? null,
    });

    if (!itemStatus) return null;

    if (!notify) return synced;

    await notifyItemUpdated({
        sellerId: shipment.sellerId,
        orderId: shipment.orderId,
        item: {
            id: shipment.itemId,
            status: synced?.itemStatus ?? itemStatus,
            trackingNumber: shipment.trackingNumber,
        },
    });

    return synced;
}
