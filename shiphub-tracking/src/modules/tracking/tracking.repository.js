import { postgresPool as pool } from '../../config/postgres.js';

export async function saveTrackingEvent(event) {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const { data } = event;

        // Create the tracking projection if shipment.booked was delayed or
        // the first event received is a carrier tracking update.
        await client.query(
            `INSERT INTO tracked_shipments (
                shipment_id, shipment_reference, item_id, carrier_code,
                tracking_number, current_status, carrier_status,
                last_tracked_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (shipment_id) DO NOTHING`,
            [
                data.shipmentId,
                data.shipmentReference ?? data.shipmentId,
                data.itemId,
                data.carrierCode,
                data.trackingNumber,
                data.status,
                data.carrierStatus ?? data.status,
                data.occurredAt,
            ]
        );

        const inserted = await client.query(
            `INSERT INTO tracking_events (
                event_id, shipment_id, status, description, location, occurred_at,
                correlation_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (shipment_id, event_id) DO NOTHING
             RETURNING event_id`,
            [
                event.eventId,
                data.shipmentId,
                data.status,
                data.description ?? null,
                data.location ?? null,
                data.occurredAt,
                event.correlationId ?? null,
            ]
        );

        // Prevent an older/out-of-order event from overwriting a newer status.
        await client.query(
            `UPDATE tracked_shipments
             SET current_status = $2,
                 carrier_status = $3,
                 tracking_number = COALESCE($4, tracking_number),
                 last_tracked_at = $5,
                 updated_at = NOW()
             WHERE shipment_id = $1
               AND (last_tracked_at IS NULL OR last_tracked_at <= $5)`,
            [
                data.shipmentId,
                data.status,
                data.carrierStatus ?? data.status,
                data.trackingNumber ?? null,
                data.occurredAt,
            ]
        );

        await client.query('COMMIT');

        return {
            duplicate: inserted.rowCount === 0,
            shipmentId: data.shipmentId,
            itemId: data.itemId,
            status: data.status,
        };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export async function findTrackingByShipmentId(shipmentId) {
    const shipmentResult = await pool.query(
        `SELECT shipment_id, shipment_reference, item_id, carrier_code,
                tracking_number, current_status, carrier_status,
                last_tracked_at, created_at, updated_at
         FROM tracked_shipments
         WHERE shipment_id = $1`,
        [shipmentId]
    );

    if (!shipmentResult.rows.length) return null;

    const eventsResult = await pool.query(
        `SELECT event_id, status, description, location, occurred_at, correlation_id
         FROM tracking_events
         WHERE shipment_id = $1
         ORDER BY occurred_at DESC`,
        [shipmentId]
    );

    return {
        ...shipmentResult.rows[0],
        events: eventsResult.rows,
    };
}
