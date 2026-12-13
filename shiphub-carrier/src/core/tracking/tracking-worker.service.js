
import { config } from "../../config/env.js";
import { logger } from "../../shared/logger.js";
import { processOneDueTrackingJob } from "./tracking-job.repository.js";

const sleep = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

export function startTrackingWorker({
  concurrency = config .tracking.concurrency,
  pollIntervalMs = config .tracking.pollIntervalMs
} = {}) {
    let stopped = false;

    async function workerLoop(workerNumber) {
        while (!stopped) {
        try {
            const result = await processOneDueTrackingJob();

            if (result) {
            logger.info(
                `[Tracking Worker ${workerNumber}]`,
                `${result.shipment.tracking_number}:`,
                `${result.event.previous_status} -> ${result.event.current_status}`
            );

            // We will use this returned event for webhook delivery
            // in the next implementation step.
            } else {
            await sleep(pollIntervalMs);
            }
        } catch (error) {
            logger.error(
            `[Tracking Worker ${workerNumber}]`,
            error.message
            );

            await sleep(pollIntervalMs);
        }
        }
    }

    const workers = Array.from(
        { length: concurrency },
        (_, index) => workerLoop(index + 1)
    );

    logger.info(
        `Tracking worker started with ${concurrency} workers`
    );

    return {
        async stop() {
            stopped = true;
            await Promise.all(workers);
            logger.info("Tracking workers stopped");
        }
    };
}
