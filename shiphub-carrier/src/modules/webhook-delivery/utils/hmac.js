import { createHmac } from "node:crypto";

export function createWebhookSignature(rawBody, timestamp, secret) {
    const digest = createHmac("sha256", secret)
        .update(`${timestamp}.`)
        .update(rawBody)
        .digest("hex");

    return `v1=${digest}`;
}