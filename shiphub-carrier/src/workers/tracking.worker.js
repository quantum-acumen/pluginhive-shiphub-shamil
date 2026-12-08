
import { setTimeout as sleep } from "node:timers/promises";

import { config } from "../config/env.js";

import {
    processOneDueTrackingJob
} from "../core/tracking/tracking-job.repository.js";

import { logger } from "../shared/logger.js";


export function startTrackingWorker({
    concurrency = config.tracking.concurrency,
    pollIntervalMs = config.tracking.pollIntervalMs
} = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
        throw new TypeError("Invalid worker concurrency");
    }

    if (
        !Number.isInteger(pollIntervalMs) ||
        pollIntervalMs < 1
    ) {
        throw new TypeError("Invalid polling interval");
    }

    const controller = new AbortController();
    const { signal } = controller;

    async function workerLoop(workerNumber) {
        while (!signal.aborted) {
            try {
                const result = await processOneDueTrackingJob();

                if (result) {
                    logger.info("Tracking status updated", {
                        worker: workerNumber,
                        trackingNumber:
                            result.shipment.tracking_number,
                        previousStatus:
                            result.event.previous_status,
                        currentStatus:
                            result.event.current_status
                    });

                    // Future:
                    // Outbox events will be created in
                    // the same transaction as tracking events.
                } else {
                    await sleep(
                        pollIntervalMs,
                        undefined,
                        { signal }
                    );
                }

            } catch (error) {
                if (signal.aborted) {
                    break;
                }

                logger.error("Tracking worker error", {
                    worker: workerNumber,
                    error: error.message
                });

                if (error.failureRecordingError) {
                    logger.error(
                        "Could not record tracking job failure",
                        {
                            worker: workerNumber,
                            error:
                                error.failureRecordingError.message
                        }
                    );
                }

                try {
                    await sleep(
                        pollIntervalMs,
                        undefined,
                        { signal }
                    );
                } catch {
                    // Expected during graceful shutdown.
                }
            }
        }

        logger.info("Tracking worker stopped", {
            worker: workerNumber
        });
    }

    const workers = Array.from(
        { length: concurrency },
        (_, index) => workerLoop(index + 1)
    );

    logger.info("Tracking workers started", {
        concurrency,
        pollIntervalMs
    });

    return {
        async stop() {
            if (signal.aborted) {
                return;
            }

            logger.info("Stopping tracking workers");

            controller.abort();

            // Wait for currently executing jobs to finish.
            await Promise.all(workers);

            logger.info("All tracking workers stopped");
        }
    };
}
