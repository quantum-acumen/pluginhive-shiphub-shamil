import { invalidateShipmentTracking } from '../services/tracking-cache.service.js';
import { postgresPool as pool } from '../config/postgres.js';
import { mapShipment } from '../utils/map-shipment.js';
import { randomUUID } from 'node:crypto';
import { mapQuote } from '../utils/map-quote.js';
import {
    INACTIVE_SHIPMENT_STATUSES,
    canApplyShipmentStatus,
} from '../constants/shipment-status.js';
import { PermanentError } from '../lib/permanent-error.js';
import { syncShipmentSearch } from '../services/shipment-search.service.js';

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
const ACTIVE_FIRST = `(s.status NOT IN ('FAILED', 'CANCELLED', 'RETURNED')) DESC, s.created_at DESC`;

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
        result.set(row.item_id, await mapShipment(row));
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
    customer = null,
    itemName = null,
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
              AND status <> ALL($3::varchar[])
            LIMIT 1
            `,
            [sellerId, quoteRow.item_id, INACTIVE_SHIPMENT_STATUSES]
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
                customer,
                item_name,
                status
            )
            VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9, $10,
                $11, $12, 'BOOKING'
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
                customer,
                itemName,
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

async function markShipmentBookedImpl({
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

        if (existingStatus === 'FAILED') {
            throw new Error(
                `Cannot save booking for shipment in ${existingStatus} state`
            );
        }

        // A carrier webhook can land before this call. Never move the
        // status backwards: only BOOKING becomes BOOKED, and values the
        // webhook (or an earlier identical call) already wrote are kept.
        await client.query(
            `
            UPDATE shipments
            SET
                carrier_shipment_id = COALESCE(carrier_shipment_id, $2),
                tracking_number = COALESCE(tracking_number, $3),
                label_url = COALESCE(label_url, $4),
                carrier_status = COALESCE(carrier_status, $5),
                status = CASE
                    WHEN status = 'BOOKING' THEN 'BOOKED'
                    ELSE status
                END,
                booked_at = COALESCE(booked_at, NOW()),
                updated_at = NOW()
            WHERE id = $1
            `,
            [
                shipmentId,
                booking.carrierShipmentId ?? null,
                booking.trackingNumber,
                booking.labelUrl ?? null,
                booking.carrierStatus ?? 'LABEL_CREATED',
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


async function markShipmentBookingOutcomeImpl({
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

/**
 * Same event = same carrier status at the same instant. Webhook events carry
 * the carrier's eventId; events pulled from the carrier's tracking endpoint
 * have none, so this also lets the two sources deduplicate each other.
 */
function isSameTrackingEvent(a, b) {
    if (a.eventId && b.eventId && a.eventId === b.eventId) return true;

    return (
        a.status === b.status &&
        Date.parse(a.occurredAt) === Date.parse(b.occurredAt)
    );
}

function sortByOccurredAt(events) {
    return [...events].sort(
        (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
    );
}

/**
 * Persists tracking pulled from the carrier (on-demand refresh).
 * `events` are already normalized by the carrier adapter:
 * [{ status, description, location, occurredAt }] with carrier statuses.
 */
async function updateShipmentTrackingImpl({
    shipmentId,
    carrierStatus,
    events = [],
}) {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const result = await client.query(
            `SELECT * FROM shipments WHERE id = $1 FOR UPDATE`,
            [shipmentId]
        );

        const shipment = result.rows[0];

        if (!shipment) {
            await client.query('COMMIT');
            return null;
        }

        const existing = Array.isArray(shipment.tracking_events)
            ? shipment.tracking_events
            : [];

        const merged = [...existing];

        for (const event of events) {
            const candidate = {
                eventId: `carrier-sync:${event.status}:${Date.parse(event.occurredAt)}`,
                shipmentId,
                carrierCode: shipment.carrier_code,
                status: event.status,
                carrierStatus: event.status,
                description: event.description ?? null,
                location: event.location ?? null,
                occurredAt: event.occurredAt,
            };

            if (!merged.some((known) => isSameTrackingEvent(known, candidate))) {
                merged.push(candidate);
            }
        }

        // The carrier's current state is authoritative for shipment status.
        const nextStatus =
            carrierStatus && canApplyShipmentStatus(shipment.status, carrierStatus)
                ? carrierStatus
                : shipment.status;

        const updated = await client.query(
            `
            UPDATE shipments
            SET
                status = $2,
                carrier_status = COALESCE($3, carrier_status),
                tracking_events = $4::jsonb,
                last_tracked_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
            `,
            [
                shipmentId,
                nextStatus,
                nextStatus === carrierStatus ? carrierStatus : null,
                JSON.stringify(sortByOccurredAt(merged)),
            ]
        );

        await client.query('COMMIT');

        return await mapShipment(updated.rows[0]);
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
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



async function applyCarrierWebhookEventImpl({
    shipmentId,
    carrierCode,
    event,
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

        const events = Array.isArray(shipment.tracking_events)
            ? shipment.tracking_events
            : [];

        // Tracking status is the carrier status, unchanged.
        const status = event.status;

        const trackingEvent = {
            eventId: event.eventId,
            shipmentId,
            carrierCode,
            status,
            carrierStatus: status,
            description: event.description ?? null,
            location: event.location ?? null,
            occurredAt: event.occurredAt,
        };

        // Duplicate: same carrier event ID, or the same status at the same
        // instant (e.g. already pulled in by a tracking refresh).
        if (events.some((existing) => isSameTrackingEvent(existing, trackingEvent))) {
            await client.query('COMMIT');

            return {
                duplicate: true,
                shipment: await mapShipment(shipment),
            };
        }

        // Avoid regressing shipment status for out-of-order webhooks.
        // The internal BOOKED event is not carrier progress; ignore it here.
        const latestEventTime = events.reduce(
            (latest, existing) => {
                if (existing.status === 'BOOKED') return latest;

                const time = Date.parse(existing.occurredAt ?? '');

                return Number.isFinite(time)
                    ? Math.max(latest, time)
                    : latest;
            },
            0
        );

        const isNewer = Date.parse(event.occurredAt) >= latestEventTime;

        const shouldUpdateStatus =
            isNewer && canApplyShipmentStatus(shipment.status, status);

        const nextStatus = shouldUpdateStatus
            ? status
            : shipment.status;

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
                tracking_events = $6::jsonb,
                last_tracked_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
            `,
            [
                shipmentId,
                nextStatus,
                shouldUpdateStatus,
                status,
                event.trackingNumber ?? null,
                JSON.stringify(sortByOccurredAt([...events, trackingEvent])),
            ]
        );

        await client.query('COMMIT');

        return {
            duplicate: false,
            // False when the event was only recorded (older or not an allowed
            // transition): the caller must not announce a change.
            applied: shouldUpdateStatus,
            shipment: await mapShipment(updated.rows[0]),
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
                     (status NOT IN ('FAILED', 'CANCELLED', 'RETURNED')) DESC,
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
    trackingNumber
}) {
    const result = await pool.query(
        `
        SELECT id, shipment_reference, tracking_number
        FROM shipments
        WHERE shipment_reference = $1
          AND carrier_code = $2
          AND (tracking_number IS NULL OR tracking_number = $3)
        LIMIT 1
        `,
        [reference, carrierCode, trackingNumber]
    );

    return result.rows[0] ?? null;
}

async function saveShipmentLabelImpl({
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

// Every write that changes a shipment clears its cached tracking view,
// after the write has committed, so a reader can never re-cache old data.
// With `search`, it also copies the new status/tracking fields to the search
// index (customer and item name were copied once, at creation).
const invalidatingWrite = (write, { search = true } = {}) => async (args) => {
    const result = await write(args);
    await invalidateShipmentTracking(args.shipmentId);
    if (search) {
        // Writes return the shipment, { shipment }, or nothing (then re-read it).
        const shipment = result?.shipment ?? (result?.status ? result : await getShipmentById(args.shipmentId));
        await syncShipmentSearch(shipment);
    }
    return result;
};

const contains = (value) => (value ? `%${value}%` : null);

export const markShipmentBooked = invalidatingWrite(markShipmentBookedImpl);
export const markShipmentBookingOutcome = invalidatingWrite(markShipmentBookingOutcomeImpl);
export const updateShipmentTracking = invalidatingWrite(updateShipmentTrackingImpl);
export const applyCarrierWebhookEvent = invalidatingWrite(applyCarrierWebhookEventImpl);
// A label changes no searchable field.
export const saveShipmentLabel = invalidatingWrite(saveShipmentLabelImpl, { search: false });

/** A seller's shipments by ID, in the order of `ids` (missing ones are skipped). */
export async function findShipmentsByIdsForSeller(ids, sellerId) {
    if (!ids.length) return [];
    const { rows } = await pool.query(
        `
        SELECT
            s.*,
            q.carrier_name,
            q.service_name
        FROM shipments s
        JOIN shipping_quotes q
            ON q.quote_id = s.quote_id
        WHERE s.id = ANY($1::uuid[])
          AND s.seller_id = $2
        `,
        [ids, String(sellerId)]
    );
    const byId = new Map(rows.map((row) => [String(row.id), row]));
    return Promise.all(ids.filter((id) => byId.has(id)).map((id) => mapShipment(byId.get(id))));
}

/**
 * One page of a seller's shipments, newest first. `status` and `carrier`
 * filter exactly; `customer` and `product` match part of the stored names;
 * `search` matches tracking number, item ID, order ID, customer or item name.
 * Text values are ILIKE patterns: escape % and _ before passing them.
 */
export async function findShipmentsForSeller({
    sellerId, status, carrier, search, customer, product, limit, offset,
}) {
    const { rows } = await pool.query(
        `
        SELECT
            s.*,
            q.carrier_name,
            q.service_name,
            COUNT(*) OVER () AS total_count
        FROM shipments s
        JOIN shipping_quotes q
            ON q.quote_id = s.quote_id
        WHERE s.seller_id = $1
          AND ($2::varchar IS NULL OR s.status = $2)
          AND ($3::varchar IS NULL OR s.carrier_code = $3)
          AND (
                $4::varchar IS NULL
                OR s.tracking_number ILIKE $4
                OR s.item_id ILIKE $4
                OR s.order_id ILIKE $4
                OR s.customer ILIKE $4
                OR s.item_name ILIKE $4
          )
          AND ($7::varchar IS NULL OR s.customer ILIKE $7)
          AND ($8::varchar IS NULL OR s.item_name ILIKE $8)
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT $5 OFFSET $6
        `,
        [
            String(sellerId), status ?? null, carrier ?? null, contains(search), limit, offset,
            contains(customer), contains(product),
        ]
    );

    return {
        rows: await Promise.all(rows.map(mapShipment)),
        total: rows.length ? Number(rows[0].total_count) : 0,
    };
}
