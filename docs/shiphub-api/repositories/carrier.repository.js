import { postgresPool as pool } from "../config/postgres.js";

export async function getEnabledCarriers() {
    const result = await pool.query(`
        SELECT code, name
        FROM carriers
        WHERE is_enabled = TRUE
        ORDER BY carrier_id ASC
    `);

    return result.rows;
}