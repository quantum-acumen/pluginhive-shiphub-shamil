import { startTrackingEventConsumer } from './consumers/tracking-event.consumer.js';
import { connectToPostgres, disconnectFromPostgres } from './config/postgres.js';

import { logger } from './lib/logger.js';


let shuttingDown = false;

async function main() {

    await connectToPostgres();
    logger.info("Tracking  worker DB connected succefully");
    
    const consumer = startTrackingEventConsumer();
    logger.info("Tracking started succefully");

    async function shutdown(signal) {
        if (shuttingDown) return;

        shuttingDown = true;

        logger.info('Shipment tracking worker shutdown requested', {
            signal,
        });

        try {
            await consumer.stop();

            await disconnectFromPostgres();

            logger.info('Shipment tracking worker stopped');

            process.exitCode = 0;
        } catch (error) {
            logger.error('Shipment tracking worker shutdown failed', {
                error: error.message,
            });

            process.exitCode = 1;
        }
    }

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}


main().catch(async(error) => {
    logger.error(`Starting Tracking api failed: ${error.message}`, error);

    await disconnectFromPostgres()
    process.exitCode = 1;
})
