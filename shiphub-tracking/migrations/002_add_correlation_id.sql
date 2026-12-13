ALTER TABLE tracking_events
    ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_tracking_events_correlation
    ON tracking_events (correlation_id);
