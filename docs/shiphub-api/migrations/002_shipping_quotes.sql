CREATE TABLE IF NOT EXISTS shipping_quotes (
    quote_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    order_id VARCHAR(100),
    item_id VARCHAR(100) NOT NULL,
    seller_id VARCHAR(100) NOT NULL,

    carrier_code VARCHAR(50) NOT NULL,
    carrier_name VARCHAR(100) NOT NULL,

    service_code VARCHAR(100) NOT NULL,
    service_name VARCHAR(100),

    price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
    currency VARCHAR(3) NOT NULL DEFAULT 'INR',

    min_days INTEGER,
    max_days INTEGER,

    from_pincode VARCHAR(20) NOT NULL,
    to_pincode VARCHAR(20) NOT NULL,
    weight_kg NUMERIC(10, 3) NOT NULL CHECK (weight_kg > 0),

    rate_snapshot JSONB,

    status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE'
        CHECK (status IN (
            'AVAILABLE',
            'BOOKING',
            'BOOKED',
            'UNKNOWN',
            'FAILED',
            'EXPIRED'
        )),

    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipping_quotes_order_id ON shipping_quotes (order_id);
CREATE INDEX IF NOT EXISTS idx_shipping_quotes_item_seller ON shipping_quotes (item_id, seller_id);
CREATE INDEX IF NOT EXISTS idx_shipping_quotes_status_expires ON shipping_quotes (status, expires_at);
