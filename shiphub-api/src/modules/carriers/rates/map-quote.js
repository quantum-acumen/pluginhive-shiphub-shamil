export function mapQuote(row) {
    if (!row) return null;

    return {
        quoteId: row.quote_id,
        orderId: row.order_id,
        itemId: row.item_id,
        sellerId: row.seller_id,

        carrierCode: row.carrier_code,
        carrierName: row.carrier_name,

        service: row.service_code,
        serviceName: row.service_name,

        pricePaise: row.price_paise,
        currency: row.currency,

        minDays: row.min_days,
        maxDays: row.max_days,

        fromPincode: row.from_pincode,
        toPincode: row.to_pincode,
        weightKg: Number(row.weight_kg),

        rateSnapshot: row.rate_snapshot,

        status: row.status,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}