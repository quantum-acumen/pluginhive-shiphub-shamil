-- Allow the carrier delivery-exception statuses on shipments.status.
--
-- 003 is never edited after release: the runner skips files already listed in
-- schema_migrations, so databases created from main keep 003's original CHECK.
-- Without this migration, webhook events with these statuses would fail the
-- constraint and end up in the DLQ.
--
-- NOT VALID: the constraint is enforced on every insert and update from now
-- on, but existing rows are not re-checked. Rows written under 003 already
-- satisfy it. Databases that had a wider status set applied earlier (as the
-- carrier status alignment migration) may hold other carrier statuses; a full
-- re-check would fail there, and that later migration re-adds the constraint
-- with the complete set anyway.
--
-- No BEGIN/COMMIT here: scripts/migrate.js runs each file in its own
-- transaction together with its schema_migrations row.

ALTER TABLE shipments
    DROP CONSTRAINT IF EXISTS shipments_status_check;

ALTER TABLE shipments
    ADD CONSTRAINT shipments_status_check
    CHECK (status IN (
        'BOOKING',
        'BOOKED',
        'UNKNOWN',
        'FAILED',
        'IN_TRANSIT',
        'OUT_FOR_DELIVERY',
        'DELIVERY_ATTEMPT_FAILED',
        'RETURN_INITIATED',
        'DELIVERED',
        'RETURNED',
        'CANCELLED'
    )) NOT VALID;
