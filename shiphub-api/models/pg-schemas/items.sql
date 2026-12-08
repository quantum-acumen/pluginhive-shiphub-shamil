CREATE TABLE IF NOT EXISTS items (
    item_id VARCHAR(40) UNIQUE PRIMARY KEY,
    seller_id INTEGER  REFERENCES sellers(seller_id),
    seller_name VARCHAR(100),
    pickup_address_id INTEGER  REFERENCES pickup_addresses(address_id),
    name VARCHAR(100),
    type VARCHAR(60)
)