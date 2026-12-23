import { postgresPool as pool } from "../../core/config/postgres.js";

/**
 * Loads catalog items together with their pickup address in ONE query
 * (not one query per item). Items without a pickup address are not returned.
 */
export async function findItemsWithPickupAddress(itemIds) {
    const { rows } = await pool.query(
        `SELECT i.item_id, i.name, i.type, i.seller_id,
                a.address_id, a.pickup_label, a.city, a.address, a.pincode
           FROM items i
           JOIN pickup_addresses a
             ON a.address_id = i.pickup_address_id AND a.seller_id = i.seller_id
          WHERE i.item_id = ANY($1::VARCHAR[])`,
        [itemIds],
    );
    return rows; // INTEGER columns come back as JS numbers
}

/**
 * Loads catalog items
 * (not one query per item). Items without a pickup address are not returned.
 */
export async function findAllItems({
    filters = {},
    limit = 20,
    skip = 0
} = {}) {
    const { search, type } = filters;

    const query = `
        SELECT *
        FROM items i
        WHERE
            (
                $1::text IS NULL
                OR (
                    i.name ILIKE '%' || $1 || '%'
                    OR i.type ILIKE '%' || $1 || '%'
                    OR i.seller_name ILIKE '%' || $1 || '%'
                    OR i.item_id ILIKE '%' || $1 || '%'
                )
            )
            AND (
                $2::text IS NULL
                OR i.type = $2
            )
        ORDER BY i.item_id
        LIMIT $3
        OFFSET $4
    `;
    const values = [
        search?.trim() || null,
        type || null,
        limit,
        skip
    ];

    const { rows } = await pool.query(query, values);

    return rows;
}

