import { postgresPool as pool } from "../../core/config/postgres.js";

export async function getEnabledCarriers() {
    const result = await pool.query(`
        SELECT code, name
        FROM carriers
        WHERE is_enabled = TRUE
        ORDER BY carrier_id ASC
    `);

    return result.rows;
}
/** Enables or disables a carrier for every seller. Returns the row, or null. */
export async function setCarrierEnabled(code, enabled) {
    const result = await pool.query(
        `UPDATE carriers
         SET is_enabled = $2, updated_at = NOW()
         WHERE code = $1
         RETURNING code, name, is_enabled`,
        [code, enabled]
    );

    return result.rows[0] ?? null;
}
