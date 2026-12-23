
import { setTimeout as sleep } from "node:timers/promises";

import { config } from "../config/env.js";

import {
    deliverOneWebhook
} from "../core/webhooks/webhooks.service.js";

import { logger } from "../shared/logger.js";


export function startWebhookWorker({
    concurrency = config.webhook.concurrency,
    pollIntervalMs = config.webhook.pollIntervalMs
} = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
        throw new TypeError("Invalid webhook concurrency");
    }

    if (
        !Number.isInteger(pollIntervalMs) ||
        pollIntervalMs < 1
    ) {
        throw new TypeError("Invalid webhook polling interval");
    }

    const controller = new AbortController();
    const { signal } = controller;

    async function workerLoop(workerNumber) {
        while (!signal.aborted) {
            try {
                const result = await deliverOneWebhook();

                if (result) {
                    // Logged by deliverOneWebhook, inside the webhook's
                    // correlation scope; go straight to the next one.
                } else {
                    await sleep(
                        pollIntervalMs,
                        undefined,
                        { signal }
                    );
                }
            } catch (error) {
                if (signal.aborted) break;

                // A failed delivery was already logged with its correlation
                // ID; anything else (e.g. the claim query) is logged here.
                if (!error.logged) {
                    logger.error("Webhook worker error", {
                        event: "webhook.worker.failed",
                        worker: workerNumber,
                        error
                    });
                }

                try {
                    await sleep(
                        pollIntervalMs,
                        undefined,
                        { signal }
                    );
                } catch {
                    // Expected during shutdown.
                }
            }
        }

        logger.info("Webhook worker stopped", {
            worker: workerNumber
        });
    }

    const workers = Array.from(
        { length: concurrency },
        (_, index) => workerLoop(index + 1)
    );

    logger.info("Webhook workers started", {
        concurrency,
        pollIntervalMs
    });

    return {
        async stop() {
            if (signal.aborted) return;

            controller.abort();

            await Promise.all(workers);
        }
    };
}
