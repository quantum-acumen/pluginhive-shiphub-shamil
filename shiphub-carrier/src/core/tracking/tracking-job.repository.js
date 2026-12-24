
import { randomUUID } from "node:crypto";

import { getPostgresPool } from "../../config/postgres.js";
import { config } from "../../config/env.js";

import { getTrackingProfile } from "../../config/tracking-config.js";

import {
    getNextTrackingStatus,
    getTrackingDescription,
    getRandomTrackingDelay,
    isTerminalStatus
} from "./tracking.engine.js";

import {
    insertTrackingOutboxEvent
} from "../webhooks/outbox.repository.js";


export async function processOneDueTrackingJob() {
    const pool = getPostgresPool();
    const client = await pool.connect();

    let jobId = null;
    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        // ----------------------------------
        // 1. Lock one available due job
        // ----------------------------------

        const jobResult = await client.query(
            `
                SELECT *
                FROM tracking_jobs
                WHERE status = 'SCHEDULED'
                  AND next_run_at <= NOW()
                ORDER BY next_run_at ASC, id ASC
                LIMIT 1
                FOR UPDATE SKIP LOCKED
            `
        );

        const job = jobResult.rows[0];

        if (!job) {
            await client.query("COMMIT");
            transactionStarted = false;

            return null;
        }

        jobId = job.id;

        // ----------------------------------
        // 2. Lock shipment
        // ----------------------------------

        const shipmentResult = await client.query(
            `
                SELECT *
                FROM carrier_shipments
                WHERE id = $1
                FOR UPDATE
            `,
            [job.shipment_id]
        );

        const shipment = shipmentResult.rows[0];

        if (!shipment) {
            await client.query(
                `
                    UPDATE tracking_jobs
                    SET status = 'FAILED',
                        last_error = 'Shipment not found',
                        updated_at = NOW()
                    WHERE id = $1
                `,
                [job.id]
            );

            await client.query("COMMIT");
            transactionStarted = false;

            return null;
        }

        // ----------------------------------
        // 3. Check terminal state
        // ----------------------------------

        if (isTerminalStatus(shipment.current_status)) {
            await client.query(
                `
                    UPDATE tracking_jobs
                    SET status = 'COMPLETED',
                        updated_at = NOW()
                    WHERE id = $1
                `,
                [job.id]
            );

            await client.query("COMMIT");
            transactionStarted = false;

            return null;
        }

        // ----------------------------------
        // 4. Get carrier/service profile
        // ----------------------------------

        const profile = getTrackingProfile(
            shipment.carrier_code,
            shipment.service_code,
            config.tracking
        );

        // ----------------------------------
        // 5. Calculate next tracking state
        // ----------------------------------

        const nextStatus = getNextTrackingStatus(
            shipment.current_status,
            {
                transitionOverrides:
                    profile.transitionOverrides
            }
        );

        if (!nextStatus) {
            await client.query(
                `
                    UPDATE tracking_jobs
                    SET status = 'COMPLETED',
                        updated_at = NOW()
                    WHERE id = $1
                `,
                [job.id]
            );

            await client.query("COMMIT");
            transactionStarted = false;

            return null;
        }

        const description = getTrackingDescription(
            nextStatus
        );

        // ----------------------------------
        // 6. Update shipment status
        // ----------------------------------

        const updateResult = await client.query(
            `
                UPDATE carrier_shipments
                SET current_status = $1,
                    updated_at = NOW()
                WHERE id = $2
                RETURNING *
            `,
            [nextStatus, shipment.id]
        );

        const updatedShipment = updateResult.rows[0];

        // ----------------------------------
        // 7. Insert tracking event
        // ----------------------------------

        const eventResult = await client.query(
            `
                INSERT INTO carrier_tracking_events (
                    event_id,
                    shipment_id,
                    previous_status,
                    current_status,
                    description
                )
                VALUES ($1, $2, $3, $4, $5)
                RETURNING *
            `,
            [
                randomUUID(),
                shipment.id,
                shipment.current_status,
                nextStatus,
                description
            ]
        );

        await insertTrackingOutboxEvent(
            client,
            updatedShipment,
            eventResult.rows[0]
        );

        // ----------------------------------
        // 8. Complete or reschedule job
        // ----------------------------------

        if (isTerminalStatus(nextStatus)) {
            await client.query(
                `
                    UPDATE tracking_jobs
                    SET status = 'COMPLETED',
                        attempt_count = 0,
                        last_error = NULL,
                        updated_at = NOW()
                    WHERE id = $1
                `,
                [job.id]
            );
        } else {
            const nextDelay = getRandomTrackingDelay({
                minDelayMs: profile.minDelayMs,
                maxDelayMs: profile.maxDelayMs
            });

            await client.query(
                `
                    UPDATE tracking_jobs
                    SET next_run_at =
                            NOW() + (
                                $1 * INTERVAL '1 millisecond'
                            ),
                        attempt_count = 0,
                        last_error = NULL,
                        updated_at = NOW()
                    WHERE id = $2
                `,
                [nextDelay, job.id]
            );
        }

        // ----------------------------------
        // 9. Commit everything
        // ----------------------------------

        await client.query("COMMIT");
        transactionStarted = false;

        return {
            shipment: updatedShipment,
            event: eventResult.rows[0]
        };

    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
            transactionStarted = false;
        }

        if (jobId !== null) {
            try {
                await recordJobFailure(jobId, error);
            } catch (failureError) {
                error.failureRecordingError = failureError;
            }
        }

        throw error;
    } finally {
        client.release();
    }
}


// ==========================================
// Retry handling
// ==========================================

async function recordJobFailure(jobId, error) {
    const pool = getPostgresPool();

    await pool.query(
        `
            UPDATE tracking_jobs
            SET attempt_count = attempt_count + 1,

                last_error = $1,

                next_run_at = NOW() + (
                    LEAST(
                        300,
                        POWER(2, LEAST(attempt_count, 8))
                    ) * INTERVAL '1 second'
                ),

                status = CASE
                    WHEN attempt_count + 1 >= $2
                    THEN 'FAILED'
                    ELSE 'SCHEDULED'
                END,

                updated_at = NOW()

            WHERE id = $3
              AND status = 'SCHEDULED'
        `,
        [
            String(
                error?.message ?? "Unknown tracking error"
            ).slice(0, 2000),

            config.tracking.maxAttempts,

            jobId
        ]
    );
}
