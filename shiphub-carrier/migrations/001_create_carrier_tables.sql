
-- =========================================
-- Carrier shipments
-- =========================================

CREATE TABLE IF NOT EXISTS carrier_shipments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    carrier_code VARCHAR(40) NOT NULL,

    reference VARCHAR(150) NOT NULL,

    tracking_number VARCHAR(100) NOT NULL,

    from_pincode VARCHAR(6) NOT NULL
        CHECK (from_pincode ~ '^[0-9]{6}$'),

    to_pincode VARCHAR(6) NOT NULL
        CHECK (to_pincode ~ '^[0-9]{6}$'),

    weight_grams INTEGER NOT NULL
        CHECK (weight_grams > 0),

    service_code VARCHAR(40) NOT NULL,

    request_fingerprint CHAR(64) NOT NULL,

    current_status VARCHAR(40) NOT NULL
        CHECK (
            current_status IN (
                'LABEL_CREATED',
                'PICKED_UP',
                'IN_TRANSIT',
                'AT_TRANSIT_HUB',
                'AT_DESTINATION_HUB',
                'OUT_FOR_DELIVERY',
                'DELIVERY_ATTEMPT_FAILED',
                'RETURN_INITIATED',
                'DELIVERED',
                'RETURNED',
                'CANCELLED'
            )
        ),

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_carrier_reference
        UNIQUE (carrier_code, reference),

    CONSTRAINT uq_carrier_tracking
        UNIQUE (carrier_code, tracking_number)
);


-- =========================================
-- Tracking events
-- =========================================

CREATE TABLE IF NOT EXISTS carrier_tracking_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    event_id UUID NOT NULL UNIQUE,

    shipment_id BIGINT NOT NULL
        REFERENCES carrier_shipments(id)
        ON DELETE RESTRICT,

    previous_status VARCHAR(40),

    current_status VARCHAR(40) NOT NULL,

    description TEXT NOT NULL,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_event_current_status
        CHECK (
            current_status IN (
                'LABEL_CREATED',
                'PICKED_UP',
                'IN_TRANSIT',
                'AT_TRANSIT_HUB',
                'AT_DESTINATION_HUB',
                'OUT_FOR_DELIVERY',
                'DELIVERY_ATTEMPT_FAILED',
                'RETURN_INITIATED',
                'DELIVERED',
                'RETURNED',
                'CANCELLED'
            )
        )
);


-- =========================================
-- Tracking jobs
-- =========================================

CREATE TABLE IF NOT EXISTS tracking_jobs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    shipment_id BIGINT NOT NULL UNIQUE
        REFERENCES carrier_shipments(id)
        ON DELETE CASCADE,

    status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED'
        CHECK (
            status IN (
                'SCHEDULED',
                'COMPLETED',
                'FAILED'
            )
        ),

    next_run_at TIMESTAMPTZ NOT NULL,

    attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK (attempt_count >= 0),

    last_error TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- =========================================
-- Indexes
-- =========================================

CREATE INDEX IF NOT EXISTS idx_tracking_jobs_due
ON tracking_jobs (next_run_at, id)
WHERE status = 'SCHEDULED';


CREATE INDEX IF NOT EXISTS idx_tracking_events_history
ON carrier_tracking_events (
    shipment_id,
    occurred_at,
    id
);


CREATE INDEX IF NOT EXISTS idx_shipments_status
ON carrier_shipments (current_status);


CREATE INDEX IF NOT EXISTS idx_shipments_reference
ON carrier_shipments (reference);
