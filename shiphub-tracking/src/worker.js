import { startTrackingEventConsumer } from './consumers/tracking-event.consumer.js';
import { connectToPostgres, disconnectFromPostgres } from './config/postgres.js';

import { logger, setLogService } from './lib/logger.js';

setLogService(process.env.SERVICE_NAME || 'shiphub-tracking-worker');


let shuttingDown = false;

async function main() {

    await connectToPostgres();
    logger.info('Tracking worker database connected', { event: 'db.connected' });
    
    const consumer = startTrackingEventConsumer();
    logger.info('Tracking worker running', { event: 'service.started' });

    async function shutdown(signal) {
        if (shuttingDown) return;

        shuttingDown = true;

        logger.info('Shipment tracking worker shutdown requested', {
            event: 'service.stopping',
            signal,
        });

        try {
            await consumer.stop();

            await disconnectFromPostgres();

            logger.info('Shipment tracking worker stopped', { event: 'service.stopped' });

            process.exitCode = 0;
        } catch (error) {
            logger.error('Shipment tracking worker shutdown failed', {
                event: 'service.stop.failed',
                error,
            });

            process.exitCode = 1;
        }
    }

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}


main().catch(async(error) => {
    logger.error('Tracking worker failed to start', { event: 'service.start.failed', error });

    await disconnectFromPostgres()
    process.exitCode = 1;
})
