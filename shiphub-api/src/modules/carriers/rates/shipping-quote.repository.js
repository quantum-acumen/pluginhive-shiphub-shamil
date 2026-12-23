import { postgresPool as pool } from "../../../core/config/postgres.js";
import { mapQuote } from "./map-quote.js";

export async function createShippingQuotes({
    orderId,
    itemId,
    sellerId,
    shipment,
    rates,
    expiresInMinutes = 15,
}) {
    if (!Array.isArray(rates) || rates.length === 0) {
        return [];
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const savedQuotes = [];

        const expiresAt = new Date(
            Date.now() + expiresInMinutes * 60 * 1000
        );

        for (const rate of rates) {
            const { rows } = await client.query(
                `
                INSERT INTO shipping_quotes (
                    order_id,
                    item_id,
                    seller_id,
                    carrier_code,
                    carrier_name,
                    service_code,
                    service_name,
                    price_paise,
                    currency,
                    min_days,
                    max_days,
                    from_pincode,
                    to_pincode,
                    weight_kg,
                    rate_snapshot,
                    expires_at
                )
                VALUES (
                    $1, $2, $3, $4, $5, $6, $7,
                    $8, $9, $10, $11, $12, $13, $14,
                    $15, $16
                )
                RETURNING *
                `,
                [
                    orderId ?? null,
                    itemId,
                    sellerId,
                    rate.carrier,
                    rate.carrierName,
                    rate.service,
                    rate.serviceName ?? null,
                    rate.pricePaise,
                    'INR',
                    rate.minDays ?? null,
                    rate.maxDays ?? null,
                    shipment.fromPincode,
                    shipment.toPincode,
                    shipment.weightKg,
                    JSON.stringify(rate),
                    expiresAt,
                ]
            );

            savedQuotes.push({
                ...mapQuote(rows[0]),
                carrier: rate.carrier,
                cheapest: rate.cheapest ?? false,
                fastest: rate.fastest ?? false,
            });
        }

        await client.query('COMMIT');

        return savedQuotes;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export async function findQuoteById(quoteId) {
    const { rows } = await pool.query(
        `
        SELECT *
        FROM shipping_quotes
        WHERE quote_id = $1
        LIMIT 1
        `,
        [quoteId]
    );

    return mapQuote(rows[0]);
}

export async function findQuoteByIdForSeller({
    quoteId,
    sellerId,
}) {
    const { rows } = await pool.query(
        `
        SELECT *
        FROM shipping_quotes
        WHERE quote_id = $1
          AND seller_id = $2
        LIMIT 1
        `,
        [quoteId, sellerId]
    );

    return mapQuote(rows[0]);
}

export async function claimQuoteForBooking({
    quoteId,
    sellerId,
}) {
    const { rows } = await pool.query(
        `
        UPDATE shipping_quotes
        SET
            status = 'BOOKING',
            updated_at = NOW()
        WHERE quote_id = $1
          AND seller_id = $2
          AND status = 'AVAILABLE'
          AND expires_at > NOW()
        RETURNING *
        `,
        [quoteId, sellerId]
    );

    return mapQuote(rows[0]);
}

export async function markQuoteAsBooked(quoteId) {
    const { rows } = await pool.query(
        `
        UPDATE shipping_quotes
        SET
            status = 'BOOKED',
            updated_at = NOW()
        WHERE quote_id = $1
          AND status = 'BOOKING'
        RETURNING *
        `,
        [quoteId]
    );

    return mapQuote(rows[0]);
}