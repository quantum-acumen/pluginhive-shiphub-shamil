-- The correlation ID of the request that created the shipment, copied onto
-- each webhook so the carrier-worker can log it and send it back to
-- shiphub-api (x-correlation-id). NULL for rows written before this column.
ALTER TABLE webhook_outbox
    ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(100);
