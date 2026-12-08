import { createWebhookSignature } from "../../utils/hmac.js";
import { fullJitterDelay } from "../../utils/backoff.js";

const pause = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

function canRetry(status) {
    return (
        status === 0 ||
        status === 408 ||
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504
    );
}

function getRetryAfter(response, maxMs) {
    const value = response.headers.get("retry-after");

    if (!value) return null;

    const seconds = Number(value);

    const delayMs = Number.isFinite(seconds)
        ? seconds * 1000
        : Date.parse(value) - Date.now();

    if (!Number.isFinite(delayMs) || delayMs <= 0) {
        return null;
    }

    return Math.min(delayMs, maxMs);
}

export async function sendTrackingEvent({
    url,
    event,
    secret,
    attempts = 6,
    timeoutMs = 2000,
    random = Math.random,
    wait = pause,
}) {
    if (!secret || !url) {
        throw new Error("Webhook URL and signing secret are required");
    }

    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 10) {
        throw new Error("Invalid webhook attempt count");
    }

    const rawBody = Buffer.from(JSON.stringify(event));

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        const timestamp = String(Math.floor(Date.now() / 1000));

        try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
            "Content-Type": "application/json",
            "X-Carrier-Timestamp": timestamp,
            "X-Carrier-Signature": createWebhookSignature(
                rawBody,
                timestamp,
                secret,
            ),
            },
            body: rawBody,
            signal: AbortSignal.timeout(timeoutMs),
        });

        if (!canRetry(response.status) || attempt === attempts) {
            return response;
        }

        const retryAfter = getRetryAfter(response, 30000);

        await response.body?.cancel().catch(() => {});

        await wait(
            retryAfter ?? fullJitterDelay(attempt, { random }),
        );
        } catch (error) {
        if (attempt === attempts) {
            throw error;
        }

        await wait(fullJitterDelay(attempt, { random }));
        }
    }

    throw new Error("Webhook delivery attempts exhausted");
}