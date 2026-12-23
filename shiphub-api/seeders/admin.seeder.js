import { postgresPool as pool } from "../src/core/config/postgres.js";
import { hashPassword } from "../src/core/security/password.js";
import { logger } from "../src/core/observability/logger.js";

const DEFAULT_ADMIN_EMAIL = "admin@shiphub.com";
const DEFAULT_ADMIN_PASSWORD = "password123@admin";

export async function seedAdmin() {
    const email = (process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).toLowerCase().trim();
    const password = process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;

    if (process.env.NODE_ENV === "production" && !process.env.ADMIN_PASSWORD) {
        throw new Error("Set ADMIN_PASSWORD before seeding an admin in production");
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const passwordHash = await hashPassword(password);

        // 1. auth user (no-op if the email already exists)
        await client.query(
            `
            INSERT INTO auth_users (email, password_hash, role, is_active)
            VALUES ($1, $2, 'ADMIN', true)
            ON CONFLICT (email) DO NOTHING
            `,
            [email, passwordHash]
        );

        // 2. admin profile, linked to that auth user (user_id is UNIQUE)
        const { rowCount } = await client.query(
            `
            INSERT INTO admin_profiles (user_id)
            SELECT user_id
            FROM auth_users
            WHERE email = $1 AND role = 'ADMIN'
            ON CONFLICT (user_id) DO NOTHING
            `,
            [email]
        );

        await client.query("COMMIT");

        logger.info(
            rowCount
                ? `Admin seeded (${email})`
                : `Admin already exists (${email}), nothing to do`
        );
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}