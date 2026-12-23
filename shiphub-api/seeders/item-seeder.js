
import { postgresPool as pool } from "../src/core/config/postgres.js";
import { logger } from "../src/core/observability/logger.js";

const ITEMS_PER_ADDRESS = 3;

// Sample item catalog
const itemCatalog = [
  { name: "Wireless Mouse", type: "Electronics" },
  { name: "Mechanical Keyboard", type: "Electronics" },
  { name: "USB-C Cable", type: "Accessories" },
  { name: "Office Chair", type: "Furniture" },
  { name: "Laptop Stand", type: "Accessories" },
  { name: "Packing Tape", type: "Packaging" },
  { name: "Storage Box", type: "Packaging" },
  { name: "Barcode Scanner", type: "Electronics" },
  { name: "Monitor", type: "Electronics" },
  { name: "Desk Lamp", type: "Furniture" },
  { name: "Printer Paper", type: "Stationery" },
  { name: "Shipping Labels", type: "Packaging" },
];

export async function seedItems() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Fetch sellers along with their pickup addresses
    const { rows: addresses } = await client.query(`
      SELECT
        s.seller_id,
        s.name,
        pa.address_id
      FROM sellers s
      INNER JOIN pickup_addresses pa
        ON pa.seller_id = s.seller_id
      ORDER BY s.seller_id, pa.address_id
    `);

    if (addresses.length === 0) {
      logger.warn("No pickup addresses found. Skipping item seeding.");
      await client.query("COMMIT");
      return;
    }

    const itemIds = [];
    const sellerIds = [];
    const sellerNames = [];
    const addressIds = [];
    const itemNames = [];
    const itemTypes = [];

    let counter = 1;

    for (const pickupAddress of addresses) {
      for (let i = 0; i < ITEMS_PER_ADDRESS; i++) {
        const item = itemCatalog[
          (counter - 1) % itemCatalog.length
        ];

        itemIds.push(`ITEM-${String(counter).padStart(4, "0")}`);
        sellerIds.push(pickupAddress.seller_id);
        sellerNames.push(pickupAddress.seller_name);
        addressIds.push(pickupAddress.address_id);
        itemNames.push(item.name);
        itemTypes.push(item.type);

        counter++;
      }
    }

    const query = `
      INSERT INTO items (
        item_id,
        seller_id,
        seller_name,
        pickup_address_id,
        name,
        type
      )
      SELECT *
      FROM UNNEST(
        $1::varchar[],
        $2::integer[],
        $3::varchar[],
        $4::integer[],
        $5::varchar[],
        $6::varchar[]
      )
      ON CONFLICT (item_id) DO NOTHING
      RETURNING item_id
    `;

    const result = await client.query(query, [
      itemIds,
      sellerIds,
      sellerNames,
      addressIds,
      itemNames,
      itemTypes,
    ]);

    await client.query("COMMIT");

    logger.info(
      `${result.rowCount} items seeded successfully`
    );

  } catch (err) {
    await client.query("ROLLBACK");
    logger.error("Error seeding items:", err);
    process.exitCode = 1;

  } finally {
    client.release();
  }
}

