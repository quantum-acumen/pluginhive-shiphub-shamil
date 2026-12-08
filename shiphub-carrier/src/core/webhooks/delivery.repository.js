
import { getPostgresPool } from "../../config/postgres.js";


export async function claimOneWebhook() {
    const pool = getPostgresPool();
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `
                SELECT *
                FROM webhook_outbox
                WHERE
                    (
                        status IN ('PENDING', 'RETRY')
                        AND next_attempt_at <= NOW()
                    )
                    OR
                    (
                        status = 'PROCESSING'
                        AND locked_at < NOW() - INTERVAL '2 minutes'
                    )
                ORDER BY next_attempt_at ASC, id ASC
                LIMIT 1
                FOR UPDATE SKIP LOCKED
            `
        );

        const event = result.rows[0];

        if (!event) {
            await client.query("COMMIT");
            return null;
        }

        await client.query(
            `
                UPDATE webhook_outbox
                SET status = 'PROCESSING',
                    locked_at = NOW()
                WHERE id = $1
            `,
            [event.id]
        );

        await client.query("COMMIT");

        return event;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}


export async function markWebhookDelivered(id) {
    const pool = getPostgresPool();

    await pool.query(
        `
            UPDATE webhook_outbox
            SET status = 'DELIVERED',
                delivered_at = NOW(),
                locked_at = NULL,
                last_error = NULL
            WHERE id = $1
              AND status = 'PROCESSING'
        `,
        [id]
    );
}


export async function markWebhookFailed(
    id,
    error,
    maxAttempts
) {
    const pool = getPostgresPool();

    await pool.query(
        `
            UPDATE webhook_outbox
            SET attempt_count = attempt_count + 1,

                last_error = $1,

                status = CASE
                    WHEN attempt_count + 1 >= $2
                    THEN 'FAILED'
                    ELSE 'RETRY'
                END,

                next_attempt_at = NOW() + (
                    LEAST(
                        3600,
                        POWER(2, LEAST(attempt_count, 10))
                    ) * INTERVAL '1 second'
                ),

                locked_at = NULL

            WHERE id = $3
              AND status = 'PROCESSING'
        `,
        [
            String(
                error?.message ?? "Webhook delivery failed"
            ).slice(0, 2000),

            maxAttempts,

            id
        ]
    );
}
