
import { randomUUID } from "node:crypto";
import { getPostgresPool } from "../../config/postgres.js";
import { getTrackingProfile } from "../../config/tracking-config.js";
import { config } from "../../config/env.js";

import {
    getTrackingDescription,
    getRandomTrackingDelay
} from "../tracking/tracking.engine.js";

import { createShipmentFingerprint } from "../../shared/fingerprint.js";
import { getCorrelationId } from "../../shared/correlation-context.js";

import { generateShippingLabelSvg } from "../../utils/shipping-label.util.js"

import { insertLabelCreatedOutboxEvent, insertTrackingOutboxEvent } from "../webhooks/outbox.repository.js";

export class ShipmentReferenceConflictError extends Error {
    constructor() {
        super(
            "Shipment reference already exists with a different payload"
        );

        this.name = "ShipmentReferenceConflictError";
        this.code = "SHIPMENT_REFERENCE_CONFLICT";
    }
}

export async function createShipmentRecord(input) {
    const pool = getPostgresPool();
    const client = await pool.connect();

    let transactionStarted = false;

    const {
        carrierCode,
        reference,
        trackingNumber,
        fromPincode,
        toPincode,
        weightGrams,
        serviceCode,
        metadata: inputMetadata = {}
    } = input;

    // Keep the caller's correlation ID with the shipment, so the tracking
    // and webhook workers can carry it on (it is not part of the fingerprint).
    const correlationId = getCorrelationId();
    const metadata = correlationId
        ? { ...inputMetadata, correlation_id: correlationId }
        : inputMetadata;

    const fingerprint = createShipmentFingerprint({
        carrierCode,
        reference,
        fromPincode,
        toPincode,
        weightGrams,
        serviceCode
    });

    try {
        const profile = getTrackingProfile(
            carrierCode,
            serviceCode,
            config.tracking
        );

        await client.query("BEGIN");
        transactionStarted = true;

        const insertResult = await client.query(
            `
                INSERT INTO carrier_shipments (
                    carrier_code,
                    reference,
                    tracking_number,
                    from_pincode,
                    to_pincode,
                    weight_grams,
                    service_code,
                    request_fingerprint,
                    current_status,
                    metadata
                )
                VALUES (
                    $1, $2, $3, $4, $5,
                    $6, $7, $8, 'LABEL_CREATED', $9
                )
                ON CONFLICT (carrier_code, reference)
                DO NOTHING
                RETURNING *
            `,
            [
                carrierCode,
                reference,
                trackingNumber,
                fromPincode,
                toPincode,
                weightGrams,
                serviceCode,
                fingerprint,
                metadata
            ]
        );

        let shipment = insertResult.rows[0];

        // ----------------------------------
        // Existing shipment / idempotency
        // ----------------------------------

        if (!shipment) {
            const existingResult = await client.query(
                `
                    SELECT *
                    FROM carrier_shipments
                    WHERE carrier_code = $1
                      AND reference = $2
                    FOR UPDATE
                `,
                [carrierCode, reference]
            );

            shipment = existingResult.rows[0];

            if (!shipment) {
                throw new Error(
                    "Unable to retrieve existing shipment"
                );
            }

            if (
                shipment.request_fingerprint.trim() !==
                fingerprint
            ) {
                throw new ShipmentReferenceConflictError();
            }

            await client.query("COMMIT");
            transactionStarted = false;

            return {
                shipment,
                created: false
            };
        }

        // ----------------------------------
        // Initial tracking event
        // ----------------------------------

        const initialEventResult = await client.query(
            `
                INSERT INTO carrier_tracking_events (
                    event_id,
                    shipment_id,
                    previous_status,
                    current_status,
                    description
                )
                VALUES (
                    $1, $2, NULL, 'LABEL_CREATED', $3
                )
                RETURNING *
            `,
            [
                randomUUID(),
                shipment.id,
                getTrackingDescription("LABEL_CREATED")
            ]
        );

        await insertTrackingOutboxEvent(
            client,
            shipment,
            initialEventResult.rows[0]
        );

        // ----------------------------------
        // Initial tracking job
        // ----------------------------------

        const initialDelay = getRandomTrackingDelay({
            minDelayMs: profile.minDelayMs,
            maxDelayMs: profile.maxDelayMs
        });

        await client.query(
            `
                INSERT INTO tracking_jobs (
                    shipment_id,
                    status,
                    next_run_at
                )
                VALUES (
                    $1,
                    'SCHEDULED',
                    NOW() + ($2 * INTERVAL '1 millisecond')
                )
            `,
            [
                shipment.id,
                initialDelay
            ]
        );

        const labelSvg = generateShippingLabelSvg({
            carrierCode,
            shipmentId: shipment.id,
            trackingNumber,
            fromPincode,
            toPincode,
            weightGrams,
            serviceCode,
        });

        await insertLabelCreatedOutboxEvent(
            client,
            shipment,
            labelSvg
        );

        await client.query("COMMIT");
        transactionStarted = false;

        return {
            shipment,
            created: true
        };
    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        throw error;
    } finally {
        client.release();
    }
}

export async function findShipmentByTrackingNumber(
    carrierCode,
    trackingNumber
) {
    const pool = getPostgresPool();

    const result = await pool.query(
        `
            SELECT *
            FROM carrier_shipments
            WHERE carrier_code = $1
              AND tracking_number = $2
        `,
        [carrierCode, trackingNumber]
    );

    return result.rows[0] ?? null;
}

export async function getShipmentTrackingHistory(
    shipmentId
) {
    const pool = getPostgresPool();

    const result = await pool.query(
        `
            SELECT
                event_id,
                previous_status,
                current_status,
                description,
                metadata,
                occurred_at
            FROM carrier_tracking_events
            WHERE shipment_id = $1
            ORDER BY occurred_at ASC, id ASC
        `,
        [shipmentId]
    );

    return result.rows;
}
