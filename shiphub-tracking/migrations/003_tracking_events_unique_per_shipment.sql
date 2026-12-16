-- A carrier event ID is only unique within one shipment: two carriers, or
-- one carrier across shipments, may reuse the same ID. Make the key
-- (shipment_id, event_id) instead of event_id alone, so a repeat of the
-- same event for the same shipment is still a no-op, but the same ID on a
-- different shipment is stored instead of silently dropped.
--
-- Safe on existing data: rows that are unique on event_id are also unique
-- on (shipment_id, event_id). shipment_id comes first so the key also
-- serves lookups by shipment. scripts/migrate.js runs this file in its own
-- transaction, so there is no BEGIN/COMMIT here.

ALTER TABLE tracking_events
    DROP CONSTRAINT IF EXISTS tracking_events_pkey;

ALTER TABLE tracking_events
    ADD CONSTRAINT tracking_events_pkey PRIMARY KEY (shipment_id, event_id);
