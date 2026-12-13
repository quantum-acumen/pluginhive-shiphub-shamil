BEGIN;

-- Allow the quote lifecycle used during label booking.
ALTER TABLE shipping_quotes
    DROP CONSTRAINT IF EXISTS shipping_quotes_status_check;

ALTER TABLE shipping_quotes
    ADD CONSTRAINT shipping_quotes_status_check
    CHECK (status IN (
        'AVAILABLE',
        'BOOKING',
        'BOOKED',
        'UNKNOWN',
        'FAILED',
        'EXPIRED'
    ));

CREATE TABLE IF NOT EXISTS shipments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_id UUID NOT NULL UNIQUE
        REFERENCES shipping_quotes (quote_id),

    shipment_reference VARCHAR(100) NOT NULL UNIQUE,
    order_id VARCHAR(100),
    item_id VARCHAR(100) NOT NULL,
    seller_id VARCHAR(100) NOT NULL,

    carrier_code VARCHAR(50) NOT NULL,
    carrier_shipment_id VARCHAR(150),
    tracking_number VARCHAR(150),
    label_url TEXT,

    service_code VARCHAR(100) NOT NULL,
    price_paise INTEGER NOT NULL CHECK (price_paise >= 0),
    currency VARCHAR(3) NOT NULL DEFAULT 'INR',

    idempotency_key VARCHAR(200) NOT NULL,

    status VARCHAR(30) NOT NULL DEFAULT 'BOOKING'
        CHECK (status IN (
            'BOOKING',
            'BOOKED',
            'UNKNOWN',
            'FAILED',
            'IN_TRANSIT',
            'OUT_FOR_DELIVERY',
            'DELIVERED',
            'CANCELLED'
        )),
    carrier_status VARCHAR(100),
    tracking_events JSONB NOT NULL DEFAULT '[]'::jsonb,

    booked_at TIMESTAMPTZ,
    last_tracked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_shipments_seller_idempotency
        UNIQUE (seller_id, idempotency_key)
);

-- One active/completed shipment per seller and item.
CREATE UNIQUE INDEX IF NOT EXISTS uq_shipments_seller_item
    ON shipments (seller_id, item_id)
    WHERE status IN (
        'BOOKING', 'UNKNOWN', 'BOOKED',
        'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'
    );

-- Supports the seller's shipment lookup by item and listing by date.
CREATE INDEX IF NOT EXISTS idx_shipments_seller_item_created
    ON shipments (seller_id, item_id, created_at DESC);

ALTER TABLE shipments
ADD COLUMN IF NOT EXISTS booking_error JSONB;

COMMIT;