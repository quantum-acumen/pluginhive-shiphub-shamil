
import { connectToMongoDb, disconnectFromMongodb } from "./config/mongodb.js";
import { connectToPostgres, disconnectFromPostgres } from "./config/postgres.js";

import {
    startShipmentWebhookWorker,
} from './workers/shipment-webhook.worker.js';

import { logger } from './lib/logger.js';

let shipmentWebhookWorker;
let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;

    shuttingDown = true;

    logger.info('Shipment worker shutdown requested', {
        signal,
    });

    try {
        await shipmentWebhookWorker?.stop();

        await disconnectFromPostgres();

        logger.info('Shipment worker stopped');

        process.exitCode = 0;
    } catch (error) {
        logger.error('Shipment worker shutdown failed', {
            error: error.message,
        });

        process.exitCode = 1;
    }
}

async function main() {

    await Promise.all([connectToMongoDb(), connectToPostgres()]);

    shipmentWebhookWorker = startShipmentWebhookWorker();

    process.once('SIGINT', () => {
        void shutdown('SIGINT');
    });

    process.once('SIGTERM', () => {
        void shutdown('SIGTERM');
    });

    logger.info('ShipHub shipment webhook worker running');
}

main().catch(async (error) => {
    logger.error('Shipment worker startup failed', {
        error: error.message,
    });

    try {
        await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
    } catch (disconnectError) {
        logger.error('Error while closing database connections', disconnectError);
    }

    process.exitCode = 1;
});
