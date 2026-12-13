CREATE TABLE tracked_shipments (
    shipment_id UUID PRIMARY KEY,
    shipment_reference VARCHAR(100) NOT NULL,
    item_id VARCHAR(100) NOT NULL,
    carrier_code VARCHAR(50) NOT NULL,
    tracking_number VARCHAR(150),

    current_status VARCHAR(50) NOT NULL,
    carrier_status VARCHAR(100),

    last_tracked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tracking_events (
    event_id VARCHAR(150) PRIMARY KEY,
    shipment_id UUID NOT NULL
        REFERENCES tracked_shipments(shipment_id),

    status VARCHAR(50) NOT NULL,
    description TEXT,
    location TEXT,
    occurred_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tracking_events_shipment_time
    ON tracking_events (shipment_id, occurred_at DESC);