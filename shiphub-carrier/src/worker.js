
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
import { initMetrics, primeWorkerSeries, startMetricsServer } from "./shared/metrics.js";

// Same port as the other workers; read by the collector sidecar on localhost.
const METRICS_PORT = Number(process.env.METRICS_PORT ?? 9464);

let trackingWorker;
let webhookWorker;
let metricsServer;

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

        await metricsServer?.close();

        await disconnectFromPostgres();

        logger.info("All workers stopped");

        process.exitCode = 0;
    } catch (error) {
        logger.error("Worker shutdown failed", { error });

        process.exitCode = 1;
    }
}

async function main() {
    initMetrics("shiphub-carrier-worker");
    primeWorkerSeries();

    await connectToPostgres();

    metricsServer = await startMetricsServer(METRICS_PORT);
    logger.info("Worker metrics listening", { event: "metrics.started", port: metricsServer.port });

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
    logger.error("Worker startup failed", { event: "service.start.failed", error });

    await disconnectFromPostgres().catch(() => {});

    process.exitCode = 1;
});
