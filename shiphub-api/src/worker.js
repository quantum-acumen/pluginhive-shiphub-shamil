
import { connectToMongoDb, disconnectFromMongodb } from "./core/config/mongodb.js";
import { connectToPostgres, disconnectFromPostgres } from "./core/config/postgres.js";

import { startTrackingResultWorker, getTrackingResultQueueAttributes } from './modules/shipments/index.js';

import { logger, setLogService } from './core/observability/logger.js';
import { initMetrics, primeBusinessSeries, registerQueueDepth, startMetricsServer } from './core/observability/metrics.js';

const SERVICE_NAME = process.env.SERVICE_NAME || 'shiphub-worker';
const METRICS_PORT = Number(process.env.METRICS_PORT ?? 9464);

setLogService(SERVICE_NAME);
initMetrics(SERVICE_NAME);
primeBusinessSeries('worker');

// Log a queue-depth failure once, not on every scrape, then once more when it recovers.
let queueDepthFailing = false;
registerQueueDepth({
    queue: 'shipment-webhook',
    readAttributes: async (names) => {
        const attributes = await getTrackingResultQueueAttributes(names);
        if (queueDepthFailing) {
            queueDepthFailing = false;
            logger.info('SQS queue depth readable again', { event: 'metrics.queue_depth.recovered', queue: 'shipment-webhook' });
        }
        return attributes;
    },
    onError: (error) => {
        if (queueDepthFailing) return;
        queueDepthFailing = true;
        logger.warn('Could not read SQS queue depth', { event: 'metrics.queue_depth.failed', queue: 'shipment-webhook', error });
    },
});

let shipmentWebhookWorker;
let metricsServer;
let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;

    shuttingDown = true;

    logger.info('Shipment worker shutdown requested', {
        event: 'service.stopping',
        signal,
    });

    try {
        await shipmentWebhookWorker?.stop();
        await metricsServer?.close();

        await disconnectFromPostgres();

        logger.info('Shipment worker stopped', { event: 'service.stopped' });

        process.exitCode = 0;
    } catch (error) {
        logger.error('Shipment worker shutdown failed', {
            event: 'service.stop.failed',
            error,
        });

        process.exitCode = 1;
    }
}

async function main() {

    await Promise.all([connectToMongoDb(), connectToPostgres()]);

    metricsServer = await startMetricsServer(METRICS_PORT);
    logger.info('Worker metrics listening', { event: 'metrics.started', port: metricsServer.port });

    shipmentWebhookWorker = startTrackingResultWorker();

    process.once('SIGINT', () => {
        void shutdown('SIGINT');
    });

    process.once('SIGTERM', () => {
        void shutdown('SIGTERM');
    });

    logger.info('ShipHub shipment webhook worker running', { event: 'service.started' });
}

main().catch(async (error) => {
    logger.error('Shipment worker startup failed', {
        event: 'service.start.failed',
        error,
    });

    try {
        await metricsServer?.close();
        await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
    } catch (disconnectError) {
        logger.error('Error while closing database connections', { event: 'db.disconnect.failed', error: disconnectError });
    }

    process.exitCode = 1;
});
