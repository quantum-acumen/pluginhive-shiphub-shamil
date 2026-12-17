-- Customer and item name copied from the order when the shipment is created,
-- so seller shipment lists/search can filter by them without reading Mongo.
-- 100 = the order model's maxlength for customer and item name.
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS customer VARCHAR(100);
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS item_name VARCHAR(100);
