
import { createHmac } from "node:crypto";

import { config } from "../../config/env.js";

import {
    claimOneWebhook,
    markWebhookDelivered,
    markWebhookFailed
} from "./delivery.repository.js";

import {
    CORRELATION_HEADER,
    getCorrelationId,
    runWithCorrelation
} from "../../shared/correlation-context.js";

import { CORRELATION_ATTRIBUTE, runInSpan, withoutTracing } from "../../shared/tracing.js";

import { recordWebhookDelivery } from "../../shared/metrics.js";
import { logger } from "../../shared/logger.js";


// Mock Express payloads name the carrier in `carrier`, Swift Post in `carrier_code`.
export function webhookSecretFor(payload, secrets = config.webhook.secrets) {
    const carrierCode = String(payload?.carrier ?? payload?.carrier_code ?? "").toUpperCase();
    const secret = secrets[carrierCode];

    if (!secret) {
        throw new Error(`No webhook secret for carrier "${carrierCode}"`);
    }

    return secret;
}

export function createWebhookSignature(timestamp, body, secret) {
    return createHmac("sha256", secret)
        .update(`${timestamp}.${body}`)
        .digest("hex");
}


async function sendWebhook(event) {
    const timestamp = Math.floor(
        Date.now() / 1000
    ).toString();

    // Serialize once. The exact same string is signed
    // and sent over HTTP.
    const body = JSON.stringify(event.payload);

    const signature = createWebhookSignature(
        timestamp,
        body,
        webhookSecretFor(event.payload)
    );
    
    const response = await fetch(config.webhook.url, {
        method: "POST",

        headers: {
            "content-type": "application/json",

            "x-carrier-event-id": event.event_id,

            "x-carrier-timestamp": timestamp,

            "x-carrier-signature": `sha256=${signature}`,

            // Lets shiphub-api log and trace this webhook under the
            // request that bought the label.
            ...(getCorrelationId() && {
                [CORRELATION_HEADER]: getCorrelationId()
            })
        },

        body,

        signal: AbortSignal.timeout(
            config.webhook.timeoutMs
        )
    });

    if (!response.ok) {
        throw new Error(
            `Webhook returned HTTP ${response.status}`
        );
    }

    return true;
}


export async function deliverOneWebhook() {
    // Polled every few seconds: an empty claim must not start a trace.
    const event = await withoutTracing(() => claimOneWebhook());

    if (!event) {
        return null;
    }

    // Older rows have no correlation ID; a new one is made for them.
    return runWithCorrelation(event.correlation_id, () =>
        runInSpan(
            "webhook.deliver",
            {
                // Set at creation: the span does not exist yet when
                // runWithCorrelation runs, so it cannot tag it.
                [CORRELATION_ATTRIBUTE]: getCorrelationId(),
                "shiphub.carrier": event.carrier_code,
                "shiphub.webhook.event_type": event.event_type,
                "shiphub.webhook.event_id": event.event_id,
                "shiphub.webhook.attempt": event.attempt_count + 1
            },
            async () => {
                try {
                    await sendWebhook(event);

                    await markWebhookDelivered(event.id);

                    recordWebhookDelivery(event.carrier_code, "delivered");

                    logger.info("Webhook delivered", {
                        event: "webhook.delivered",
                        carrier: event.carrier_code,
                        eventType: event.event_type,
                        eventId: event.event_id
                    });

                    return {
                        id: event.id,
                        eventId: event.event_id,
                        eventType: event.event_type,
                        carrier: event.carrier_code,
                        status: "DELIVERED"
                    };
                } catch (error) {
                    await markWebhookFailed(
                        event.id,
                        error,
                        config.webhook.maxAttempts
                    );

                    recordWebhookDelivery(event.carrier_code, "failed");

                    logger.error("Webhook delivery failed", {
                        event: "webhook.delivery.failed",
                        carrier: event.carrier_code,
                        eventType: event.event_type,
                        eventId: event.event_id,
                        attempt: event.attempt_count + 1,
                        error
                    });
                    error.logged = true;

                    throw error;
                }
            }
        )
    );
}
