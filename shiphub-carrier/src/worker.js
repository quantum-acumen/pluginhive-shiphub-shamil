
import {
    connectToPostgres,
    disconnectFromPostgres
} from "./config/postgres.js";

import {
    startTrackingWorker
} from "./workers/tracking.worker.js";

import {
    startWebhookWorker
} from "./workers/webhook.worker.js";

import { logger } from "./shared/logger.js";

let trackingWorker;
let webhookWorker;

let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;

    shuttingDown = true;

    logger.info("Shutdown requested", { signal });

    try {
        await Promise.all([
            trackingWorker?.stop(),
            webhookWorker?.stop()
        ]);

        await disconnectFromPostgres();

        logger.info("All workers stopped");

        process.exitCode = 0;
    } catch (error) {
        logger.error("Worker shutdown failed", {
            error: error.message
        });

        process.exitCode = 1;
    }
}

async function main() {
    await connectToPostgres();

    trackingWorker = startTrackingWorker();

    webhookWorker = startWebhookWorker();

    process.once("SIGINT", () => {
        void shutdown("SIGINT");
    });

    process.once("SIGTERM", () => {
        void shutdown("SIGTERM");
    });

    logger.info("Carrier simulator workers running");
}

main().catch(async (error) => {
    logger.error("Worker startup failed", {
        error: error.message
    });

    await disconnectFromPostgres().catch(() => {});

    process.exitCode = 1;
});
