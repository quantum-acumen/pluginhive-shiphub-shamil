import { postgresPool as pool } from "../src/core/config/postgres.js";
import { hashPassword } from "../src/core/security/password.js";
import { logger } from "../src/core/observability/logger.js";

const DEFAULT_SELLER_PASSWORD = "password1234";

const sellers = [
  { name: "Aron Jleventus", email: "aronle@email.com" },
  { name: "Nooh Mespotamian", email: "noohmesa@email.com" },
  { name: "Idris Habibi", email: "habibi@email.com" },
  { name: "Karthik Amaal", email: "kamaal@email.com" },
  { name: "Ishaak Ibra", email: "ibnibra@email.com" },
];

// The demo password is in Git, so production (the Day 41 demo seed) must
// supply its own: SEED_SELLER_PASSWORD comes from SSM in that task definition.
function sellerPassword() {
    if (process.env.NODE_ENV === "production" && !process.env.SEED_SELLER_PASSWORD) {
        throw new Error("Set SEED_SELLER_PASSWORD before seeding sellers in production");
    }
    return process.env.SEED_SELLER_PASSWORD || DEFAULT_SELLER_PASSWORD;
}

export async function seedSellers() {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const defaultPasswordHash = await hashPassword(sellerPassword());
        const emails = sellers.map((s) => s.email.toLowerCase().trim());
        const names = sellers.map((s) => s.name);

    const authQuery = `
        WITH input_rows AS (
            SELECT * FROM UNNEST($1::text[], $2::text[]) AS t(email, name)
        ),
        inserted AS (
            INSERT INTO auth_users (email, password_hash, role, is_active)
            SELECT email, $3, 'SELLER', true
            FROM input_rows
            ON CONFLICT (email) DO NOTHING
            RETURNING user_id, email
        )
        SELECT u.user_id, i.name
        FROM input_rows i
        JOIN (
            SELECT user_id, email FROM inserted
            UNION ALL
            SELECT user_id, email FROM auth_users WHERE email = ANY($1::text[])
        ) u ON LOWER(u.email) = LOWER(i.email);
        `;

        const { rows: userRows } = await client.query(authQuery, [
            emails,
            names,
            defaultPasswordHash,
        ]);

        if (userRows.length > 0) {
        const sellerQuery = `
            INSERT INTO sellers (user_id, name)
            SELECT * FROM UNNEST($1::int[], $2::text[])
            ON CONFLICT (user_id) DO NOTHING
            RETURNING *;
        `;

        await client.query(sellerQuery, [
            userRows.map((r) => r.user_id),
            userRows.map((r) => r.name),
        ]);
        }

        await client.query("COMMIT");
        logger.info("Sellers and linked auth_users seeded");
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}
