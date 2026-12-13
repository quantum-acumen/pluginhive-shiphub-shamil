
import { connectToMongoDb, disconnectFromMongodb } from "./config/mongodb.js";
import { connectToPostgres, disconnectFromPostgres } from "./config/postgres.js";

import { startTrackingResultWorker} from './workers/tracking-result.worker.js';

import { logger, setLogService } from './lib/logger.js';

setLogService(process.env.SERVICE_NAME || 'shiphub-worker');

let shipmentWebhookWorker;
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
        await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
    } catch (disconnectError) {
        logger.error('Error while closing database connections', { event: 'db.disconnect.failed', error: disconnectError });
    }

    process.exitCode = 1;
});
