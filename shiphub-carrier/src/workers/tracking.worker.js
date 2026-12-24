
import { setTimeout as sleep } from "node:timers/promises";

import { config } from "../config/env.js";

import { processOneDueTrackingJob } from "../core/tracking/tracking-job.repository.js";

import { logger } from "../shared/logger.js";
import { runWithCorrelation } from "../shared/correlation-context.js";
import { recordStatusChange } from "../shared/metrics.js";
import { CORRELATION_ATTRIBUTE, recordSpan, withoutTracing } from "../shared/tracing.js";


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
                const startedAt = new Date();

                // Polled every few seconds: an empty poll must not start a trace.
                const result = await withoutTracing(() => processOneDueTrackingJob());

                if (result) {
                    const { shipment, event } = result;
                    const correlationId = shipment.metadata?.correlation_id;

                    runWithCorrelation(correlationId, () => {
                        recordSpan("tracking.advance", {
                            [CORRELATION_ATTRIBUTE]: correlationId,
                            "shiphub.carrier": shipment.carrier_code,
                            "shiphub.shipment.previous_status": event.previous_status,
                            "shiphub.shipment.status": event.current_status
                        }, startedAt);

                        recordStatusChange(shipment.carrier_code, event.current_status);

                        logger.info("Tracking status updated", {
                            event: "tracking.status.changed",
                            worker: workerNumber,
                            carrier: shipment.carrier_code,
                            trackingNumber: shipment.tracking_number,
                            reference: shipment.reference,
                            previousStatus: event.previous_status,
                            currentStatus: event.current_status
                        });
                    });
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
                    event: "tracking.job.failed",
                    worker: workerNumber,
                    error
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
