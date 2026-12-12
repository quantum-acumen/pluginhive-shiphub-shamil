import { postgresPool as pool } from '../config/postgres.js';
import { mapShipment } from '../utils/map-shipment.js';
import { randomUUID } from 'node:crypto';
import { mapQuote } from '../utils/map-quote.js';
import { ALLOWED_TRANSITIONS } from '../constants/shipment-status.js';
import { PermanentError } from '../lib/permanent-error.js';

export async function getShipmentById(shipmentId, db = pool) {
    const { rows } = await db.query(
        `
        SELECT
            s.*,
            q.carrier_name,
            q.service_name
        FROM shipments s
        JOIN shipping_quotes q
            ON q.quote_id = s.quote_id
        WHERE s.id = $1
        LIMIT 1
        `,
        [shipmentId]
    );

    return mapShipment(rows[0]);
}

// Active shipment first, then most recent
const ACTIVE_FIRST = `(s.status NOT IN ('FAILED', 'CANCELLED')) DESC, s.created_at DESC`;

export async function getShipmentByItemId(sellerId, itemId, db = pool) {
    const { rows } = await db.query(
        `
        SELECT s.*, q.carrier_name, q.service_name
        FROM shipments s
        JOIN shipping_quotes q ON q.quote_id = s.quote_id
        WHERE s.seller_id = $1
          AND s.item_id = $2
        ORDER BY ${ACTIVE_FIRST}
        LIMIT 1
        `,
        [String(sellerId), String(itemId)]
    );

    return mapShipment(rows[0]);
}

// sellerId = null -> admin (all sellers)
export async function findShipmentsByItemIds(itemIds, sellerId, db = pool) {
    const result = new Map();
    if (!itemIds?.length) return result;

    const { rows } = await db.query(
        `
        SELECT DISTINCT ON (s.item_id)
            s.*, q.carrier_name, q.service_name
        FROM shipments s
        JOIN shipping_quotes q ON q.quote_id = s.quote_id
        WHERE ($1::varchar IS NULL OR s.seller_id = $1)
          AND s.item_id = ANY($2::varchar[])
        ORDER BY s.item_id, ${ACTIVE_FIRST}
        `,
        [sellerId === null ? null : String(sellerId), itemIds.map(String)]
    );

    for (const row of rows) {
        result.set(row.item_id, mapShipment(row));
    }
    return result;
}

export async function getExistingByIdempotency(
    sellerId,
    idempotencyKey,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT s.*, q.carrier_name, q.service_name
        FROM shipments s
        JOIN shipping_quotes q ON q.quote_id = s.quote_id
        WHERE s.seller_id = $1
          AND s.idempotency_key = $2
        LIMIT 1
        `,
        [sellerId, idempotencyKey]
    );

    return mapShipment(rows[0]);
}

export async function getExistingByQuote(quoteId, db = pool) {
    const { rows } = await db.query(
        `
        SELECT s.*, q.carrier_name, q.service_name
        FROM shipments s
        JOIN shipping_quotes q ON q.quote_id = s.quote_id
        WHERE s.quote_id = $1
        LIMIT 1
        `,
        [quoteId]
    );

    return mapShipment(rows[0]);
}

export async function reserveShipmentBooking({
    quoteId,
    sellerId,
    idempotencyKey,
}) {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // 1. Check whether this request was already processed (client passed LAST).
        const existingRequest = await getExistingByIdempotency(
            sellerId,
            idempotencyKey,
            client
        );

        if (existingRequest) {
            await client.query('COMMIT');

            if (existingRequest.quoteId !== quoteId) {
                return { kind: 'IDEMPOTENCY_CONFLICT' };
            }

            return {
                kind: 'EXISTING',
                shipment: existingRequest,
            };
        }

        // 2. Lock the quote while checking and reserving it.
        const quoteResult = await client.query(
            `
            SELECT *
            FROM shipping_quotes
            WHERE quote_id = $1
              AND seller_id = $2
            FOR UPDATE
            `,
            [quoteId, sellerId]
        );

        if (!quoteResult.rows.length) {
            await client.query('COMMIT');
            return { kind: 'NOT_FOUND' };
        }

        const quoteRow = quoteResult.rows[0];

        // 3. Check whether this quote has already produced a shipment (client passed LAST).
        const existingQuoteShipment = await getExistingByQuote(
            quoteId,
            client
        );

        if (existingQuoteShipment) {
            await client.query('COMMIT');

            return {
                kind: 'EXISTING',
                shipment: existingQuoteShipment,
            };
        }

        // 4. Check expiry.
        if (new Date(quoteRow.expires_at) <= new Date()) {
            if (quoteRow.status === 'AVAILABLE') {
                await client.query(
                    `
                    UPDATE shipping_quotes
                    SET status = 'EXPIRED',
                        updated_at = NOW()
                    WHERE quote_id = $1
                    `,
                    [quoteId]
                );
            }

            await client.query('COMMIT');
            return { kind: 'EXPIRED' };
        }

        // 5. Only available quotes can be booked.
        if (quoteRow.status !== 'AVAILABLE') {
            await client.query('COMMIT');

            return {
                kind: 'NOT_AVAILABLE',
                quoteStatus: quoteRow.status,
            };
        }

        // 6. Prevent another active shipment for this seller's item.
        const existingItemShipment = await client.query(
            `
            SELECT id
            FROM shipments
            WHERE seller_id = $1
              AND item_id = $2
              AND status IN (
                  'BOOKING',
                  'UNKNOWN',
                  'BOOKED',
                  'IN_TRANSIT',
                  'OUT_FOR_DELIVERY',
                  'DELIVERED'
              )
            LIMIT 1
            `,
            [sellerId, quoteRow.item_id]
        );

        if (existingItemShipment.rows.length) {
            await client.query('COMMIT');

            return {
                kind: 'ITEM_ALREADY_HAS_SHIPMENT',
            };
        }

        // 7. Generate the stable reference sent to the carrier.
        const shipmentReference = `SHIP-${randomUUID()}`;

        // 8. Create ShipHub's local shipment reservation.
        const inserted = await client.query(
            `
            INSERT INTO shipments (
                quote_id,
                shipment_reference,
                order_id,
                item_id,
                seller_id,
                carrier_code,
                service_code,
                price_paise,
                currency,
                idempotency_key,
                status
            )
            VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9, $10, 'BOOKING'
            )
            RETURNING id
            `,
            [
                quoteRow.quote_id,
                shipmentReference,
                quoteRow.order_id,
                quoteRow.item_id,
                quoteRow.seller_id,
                quoteRow.carrier_code,
                quoteRow.service_code,
                quoteRow.price_paise,
                quoteRow.currency,
                idempotencyKey,
            ]
        );

        // 9. Claim the quote.
        await client.query(
            `
            UPDATE shipping_quotes
            SET status = 'BOOKING',
                updated_at = NOW()
            WHERE quote_id = $1
            `,
            [quoteId]
        );

        // Client passed LAST
        const shipment = await getShipmentById(
            inserted.rows[0].id,
            client
        );

        await client.query('COMMIT');

        return {
            kind: 'RESERVED',
            quote: mapQuote(quoteRow),
            shipment,
        };
    } catch (error) {
        await client.query('ROLLBACK');

        // Handle races prevented by unique constraints (transaction is aborted, so omit `client` to use `pool`).
        if (error.code === '23505') {
            const existingRequest = await getExistingByIdempotency(
                sellerId,
                idempotencyKey
            );

            if (existingRequest) {
                return existingRequest.quoteId === quoteId
                    ? {
                        kind: 'EXISTING',
                        shipment: existingRequest,
                    }
                    : { kind: 'IDEMPOTENCY_CONFLICT' };
            }

            const existingQuote = await getExistingByQuote(quoteId);

            if (existingQuote) {
                return {
                    kind: 'EXISTING',
                    shipment: existingQuote,
                };
            }

            return {
                kind: 'ITEM_ALREADY_HAS_SHIPMENT',
            };
        }

        throw error;
    } finally {
        client.release();
    }
}

export async function markShipmentBooked({
    shipmentId,
    booking,
}) {

    const client = await pool.connect();

    try {
        // FOR UPDATE only holds the row lock inside a transaction.
        await client.query('BEGIN');

        const current = await client.query(
            `
            SELECT id, quote_id, status
            FROM shipments
            WHERE id = $1
            FOR UPDATE
            `,
            [shipmentId]
        );

        if (!current.rows.length) {
            throw new Error('Shipment not found');
        }

        const existingStatus = current.rows[0].status;

        // Support repeated persistence calls without overwriting
        // an already completed booking.
        if (existingStatus === 'BOOKED') {
            const existing = await getShipmentById(
                shipmentId,
                client
            );

            await client.query('COMMIT');
            return existing;
        }

        if (existingStatus !== 'BOOKING') {
            throw new Error(
                `Cannot save booking for shipment in ${existingStatus} state`
            );
        }

        await client.query(
            `
            UPDATE shipments
            SET
                carrier_shipment_id = $2,
                tracking_number = $3,
                label_url = $4,
                carrier_status = $5,
                status = 'BOOKED',
                booked_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            `,
            [
                shipmentId,
                booking.carrierShipmentId ?? null,
                booking.trackingNumber,
                booking.labelUrl ?? null,
                booking.carrierStatus ?? 'BOOKED',
            ]
        );

        await client.query(
            `
            UPDATE shipping_quotes
            SET status = 'BOOKED',
                updated_at = NOW()
            WHERE quote_id = $1
            `,
            [current.rows[0].quote_id]
        );

        const shipment = await getShipmentById(
            shipmentId,
            client
        );

        await client.query('COMMIT');

        return shipment;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}


export async function markShipmentBookingOutcome({
    shipmentId,
    status,
    error,
}) {
    if (!['FAILED', 'UNKNOWN'].includes(status)) {
        throw new Error(
            'Booking outcome must be FAILED or UNKNOWN'
        );
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const current = await client.query(
            `
            SELECT quote_id, status
            FROM shipments
            WHERE id = $1
            FOR UPDATE
            `,
            [shipmentId]
        );

        if (!current.rows.length) {
            throw new Error('Shipment not found');
        }

        // Only change the result of an active booking request.
        // Never downgrade a successful booking.
        if (current.rows[0].status !== 'BOOKING') {
            await client.query('COMMIT');
            return;
        }

        await client.query(
            `
            UPDATE shipments
            SET
                status = $2,
                booking_error = $3::jsonb,
                updated_at = NOW()
            WHERE id = $1
            `,
            [
                shipmentId,
                status,
                JSON.stringify({
                    kind: error?.kind ?? 'unknown',
                    message: error?.message ?? 'Carrier booking failed',
                    carrierStatus: error?.status ?? null,
                }),
            ]
        );

        await client.query(
            `
            UPDATE shipping_quotes
            SET status = $2,
                updated_at = NOW()
            WHERE quote_id = $1
            `,
            [current.rows[0].quote_id, status]
        );

        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export async function findShipmentByIdForSeller({
    shipmentId,
    sellerId,
}) {
    const { rows } = await pool.query(
        `
        SELECT
            s.*,
            q.carrier_name,
            q.service_name
        FROM shipments s
        JOIN shipping_quotes q
            ON q.quote_id = s.quote_id
        WHERE s.id = $1
          AND s.seller_id = $2
        LIMIT 1
        `,
        [shipmentId, sellerId]
    );

    return mapShipment(rows[0]);
}

export async function findShipmentByItemForSeller({
    itemId,
    sellerId,
}) {
    const { rows } = await pool.query(
        `
        SELECT
            s.*,
            q.carrier_name,
            q.service_name
        FROM shipments s
        JOIN shipping_quotes q
            ON q.quote_id = s.quote_id
        WHERE s.item_id = $1
          AND s.seller_id = $2
        ORDER BY s.created_at DESC
        LIMIT 1
        `,
        [itemId, sellerId]
    );

    return mapShipment(rows[0]);
}

const TRACKING_STATUSES = [
    'BOOKED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
];

export async function updateShipmentTracking({
    shipmentId,
    status,
    carrierStatus,
    events,
}) {
    if (!TRACKING_STATUSES.includes(status)) {
        throw new Error(`Invalid tracking status: ${status}`);
    }

    if (!Array.isArray(events)) {
        throw new Error('Tracking events must be an array');
    }

    const { rows } = await pool.query(
        `
        WITH updated AS (
            UPDATE shipments
            SET
                status = CASE
                    WHEN status IN ('DELIVERED', 'CANCELLED')
                        THEN status
                    WHEN status IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY')
                         AND $2 = 'BOOKED'
                        THEN status
                    WHEN status = 'OUT_FOR_DELIVERY'
                         AND $2 = 'IN_TRANSIT'
                        THEN status
                    ELSE $2
                END,
                carrier_status = $3,
                tracking_events = $4::jsonb,
                last_tracked_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
              AND status <> 'FAILED'
            RETURNING *
        )
        SELECT
            updated.*,
            q.carrier_name,
            q.service_name
        FROM updated
        JOIN shipping_quotes q
            ON q.quote_id = updated.quote_id
        `,
        [
            shipmentId,
            status,
            carrierStatus ?? null,
            JSON.stringify(events),
        ]
    );

    return mapShipment(rows[0]);
}

export async function findShipmentByCarrierReference({
    carrierCode,
    reference,
}) {
    const { rows } = await pool.query(
        `
        SELECT s.*, q.carrier_name, q.service_name
        FROM shipments s
        JOIN shipping_quotes q
            ON q.quote_id = s.quote_id
        WHERE s.carrier_code = $1
          AND s.shipment_reference = $2
        LIMIT 1
        `,
        [carrierCode, reference]
    );

    return mapShipment(rows[0]);
}



export async function applyCarrierWebhookEvent({
    shipmentId,
    carrierCode,
    event,
    status,
}) {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const result = await client.query(
            `
            SELECT *
            FROM shipments
            WHERE id = $1
            FOR UPDATE
            `,
            [shipmentId]
        );

        if (!result.rows.length) {
            await client.query('COMMIT');
            return null;
        }

        const shipment = result.rows[0];

        // Ensure the event belongs to the carrier associated with this shipment.
        if (
            shipment.carrier_code.toUpperCase() !==
            carrierCode.toUpperCase()
        ) {
            throw new PermanentError('Webhook carrier code mismatch');
        }

        // Reject a webhook that doesn't match the booked tracking number.
        if (
            shipment.tracking_number &&
            event.trackingNumber &&
            shipment.tracking_number !== event.trackingNumber
        ) {
            throw new PermanentError('Webhook tracking number mismatch');
        }

        if (
            shipment.carrier_shipment_id &&
            event.carrierShipmentId &&
            shipment.carrier_shipment_id !== event.carrierShipmentId
        ) {
            throw new PermanentError('Webhook carrier shipment ID mismatch');
        }

        const events = Array.isArray(shipment.tracking_events)
            ? shipment.tracking_events
            : [];

        // Duplicate identity:
        // shipment ID + carrier code + carrier event ID.
        const duplicate = events.some(
            (existing) =>
                existing.eventId === event.eventId &&
                existing.carrierCode === carrierCode &&
                existing.shipmentId === shipmentId
        );

        if (duplicate) {
            await client.query('COMMIT');

            return {
                duplicate: true,
                shipment: mapShipment(shipment),
            };
        }

        const trackingEvent = {
            eventId: event.eventId,
            shipmentId,
            carrierCode,
            status,
            carrierStatus: event.status,
            description: event.description ?? null,
            location: event.location ?? null,
            occurredAt: event.occurredAt,
        };

        // Avoid regressing shipment status for out-of-order webhooks.
        const latestEventTime = events.reduce(
            (latest, existing) => {
                const time = Date.parse(existing.occurredAt ?? '');

                return Number.isFinite(time)
                    ? Math.max(latest, time)
                    : latest;
            },
            0
        );

        const incomingEventTime = Date.parse(event.occurredAt);
        const isNewer = incomingEventTime >= latestEventTime;

        const canTransition =
            shipment.status === status ||
            (ALLOWED_TRANSITIONS[shipment.status] ?? []).includes(status);

        const shouldUpdateStatus = isNewer && canTransition;

        const nextStatus = shouldUpdateStatus
            ? status
            : shipment.status;

        // Keep events in chronological order.
        const updatedEvents = [...events, trackingEvent].sort(
            (a, b) =>
                Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
        );

        const updated = await client.query(
            `
            UPDATE shipments
            SET
                status = $2,
                carrier_status = CASE
                    WHEN $3 THEN $4
                    ELSE carrier_status
                END,
                tracking_number = COALESCE(tracking_number, $5),
                carrier_shipment_id = COALESCE(carrier_shipment_id, $6),
                tracking_events = $7::jsonb,
                last_tracked_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
            `,
            [
                shipmentId,
                nextStatus,
                shouldUpdateStatus,
                event.status,
                event.trackingNumber ?? null,
                event.carrierShipmentId ?? null,
                JSON.stringify(updatedEvents),
            ]
        );

        await client.query('COMMIT');

        return {
            duplicate: false,
            // False when the event was only recorded (older or not an allowed
            // transition): the caller must not announce a change.
            applied: shouldUpdateStatus,
            shipment: mapShipment(updated.rows[0]),
        };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}


export async function getQuoteBySellerAndQuoteId({sellerId, quoteId}) {
    const query = `
        SELECT *
        FROM shipping_quotes
        WHERE seller_id = $1
          AND quote_id = $2
    `;
    const result = await pool.query(query, [sellerId, quoteId]);
    return result.rows[0] || null;
}

export async function findItemIdsByShipmentStatus(sellerId, statuses, db = pool) {
    if (!statuses?.length) return [];

    const { rows } = await db.query(
        `
        SELECT item_id
        FROM (
            SELECT DISTINCT ON (item_id) item_id, status
            FROM shipments
            WHERE seller_id = $1
            ORDER BY item_id,
                     (status NOT IN ('FAILED', 'CANCELLED')) DESC,
                     created_at DESC
        ) latest
        WHERE status = ANY($2::varchar[])
        `,
        [String(sellerId), statuses.map(String)]
    );

    return rows.map((r) => r.item_id);
}


export async function findShipmentForLabel({
    reference,
    carrierCode,
    trackingNumber,
}) {
    const result = await pool.query(
        `
        SELECT id, shipment_reference, tracking_number
        FROM shipments
        WHERE shipment_reference = $1
          AND carrier_code = $2
          AND tracking_number = $3
        LIMIT 1
        `,
        [reference, carrierCode, trackingNumber]
    );

    return result.rows[0] ?? null;
}

export async function saveShipmentLabel({
    shipmentId,
    labelKey,
}) {
    const result = await pool.query(
        `
        UPDATE shipments
        SET label_url = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, label_url
        `,
        [shipmentId, labelKey]
    );

    return result.rows[0] ?? null;
}
