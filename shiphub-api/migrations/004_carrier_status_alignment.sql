BEGIN;

-- shipments.status now mirrors the carrier's own status once tracking starts.
ALTER TABLE shipments
    DROP CONSTRAINT IF EXISTS shipments_status_check;

ALTER TABLE shipments
    ADD CONSTRAINT shipments_status_check
    CHECK (status IN (
        -- ShipHub-internal booking lifecycle
        'BOOKING',
        'BOOKED',
        'UNKNOWN',
        'FAILED',
        -- carrier statuses (shiphub-carrier tracking engine)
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
    ));

-- Carrier status can no longer be 'BOOKED'; the first carrier status is LABEL_CREATED.
UPDATE shipments
SET carrier_status = 'LABEL_CREATED'
WHERE carrier_status = 'BOOKED';

-- One active/completed shipment per seller and item. "Active" now means
-- anything that is not FAILED, CANCELLED or RETURNED, so the new carrier
-- statuses (LABEL_CREATED, PICKED_UP, ...) are covered too.
DROP INDEX IF EXISTS uq_shipments_seller_item;

CREATE UNIQUE INDEX uq_shipments_seller_item
    ON shipments (seller_id, item_id)
    WHERE status NOT IN ('FAILED', 'CANCELLED', 'RETURNED');

COMMIT;
