
CREATE TABLE IF NOT EXISTS webhook_outbox (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    event_id UUID NOT NULL UNIQUE,

    shipment_id BIGINT NOT NULL
        REFERENCES carrier_shipments(id)
        ON DELETE RESTRICT,

    carrier_code VARCHAR(40) NOT NULL,

    event_type VARCHAR(100) NOT NULL,

    payload JSONB NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (
            status IN (
                'PENDING',
                'PROCESSING',
                'RETRY',
                'DELIVERED',
                'FAILED'
            )
        ),

    attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK (attempt_count >= 0),

    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    locked_at TIMESTAMPTZ,

    last_error TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    delivered_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_webhook_outbox_pending
ON webhook_outbox(next_attempt_at, id)
WHERE status IN ('PENDING', 'RETRY');

CREATE INDEX IF NOT EXISTS idx_webhook_outbox_stale
ON webhook_outbox(locked_at)
WHERE status = 'PROCESSING';

CREATE INDEX IF NOT EXISTS idx_webhook_outbox_shipment
ON webhook_outbox(shipment_id, created_at);
