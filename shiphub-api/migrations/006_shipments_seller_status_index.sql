CREATE INDEX IF NOT EXISTS idx_shipments_seller_status_created
    ON shipments (seller_id, status, created_at DESC, id DESC);