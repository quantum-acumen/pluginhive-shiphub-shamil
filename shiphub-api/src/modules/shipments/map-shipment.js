import { getShipmentLabelUrl } from "./labels/shipment-label.util.js";

export async function mapShipment(row) {
    if (!row) return null;

    return  {
        id: row.id,
        reference: row.shipment_reference,
        shipmentReference: row.shipment_reference,
        shipmentId: row.shipment_reference,

        quoteId: row.quote_id,

        orderId: row.order_id,
        itemId: row.item_id,
        sellerId: row.seller_id,

        customer: row.customer ?? null,
        itemName: row.item_name ?? null,

        carrierCode: row.carrier_code,
        carrier: row.carrier_code,
        carrierName: row.carrier_name,

        carrierShipmentId: row.carrier_shipment_id,
        trackingNumber: row.tracking_number,
        labelUrl: row.label_url ? await getShipmentLabelUrl({labelMeta: row.label_url}) : null,

        service: row.service_code,
        serviceName: row.service_name,

        pricePaise: row.price_paise,
        currency: row.currency,

        idempotencyKey: row.idempotency_key,

        status: row.status,
        carrierStatus: row.carrier_status,
        trackingEvents: row.tracking_events ?? [],

        bookedAt: row.booked_at,
        lastTrackedAt: row.last_tracked_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}