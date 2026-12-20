
import { createHmac } from "node:crypto";

import { config } from "../../config/env.js";

import {
    claimOneWebhook,
    markWebhookDelivered,
    markWebhookFailed
} from "./delivery.repository.js";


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

            "x-carrier-signature": `sha256=${signature}`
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
    const event = await claimOneWebhook();

    if (!event) {
        return null;
    }

    try {
        await sendWebhook(event);

        await markWebhookDelivered(event.id);

        return {
            id: event.id,
            eventId: event.event_id,
            status: "DELIVERED"
        };
    } catch (error) {
        await markWebhookFailed(
            event.id,
            error,
            config.webhook.maxAttempts
        );

        throw error;
    }
}
