import { startTrackingEventConsumer } from './consumers/tracking-event.consumer.js';
import { connectToPostgres, disconnectFromPostgres } from './config/postgres.js';

import { logger, setLogService } from './lib/logger.js';
import { initMetrics, registerQueueDepth, startMetricsServer } from './lib/metrics.js';
import { getTrackingQueueAttributes } from './queues/tracking-event.queue.js';

const SERVICE_NAME = process.env.SERVICE_NAME || 'shiphub-tracking-worker';
const METRICS_PORT = Number(process.env.METRICS_PORT ?? 9464);

setLogService(SERVICE_NAME);
initMetrics(SERVICE_NAME);

// Log a queue-depth failure once, not on every scrape, then once more when it recovers.
let queueDepthFailing = false;
registerQueueDepth({
    queue: 'tracking',
    readAttributes: async (names) => {
        const attributes = await getTrackingQueueAttributes(names);
        if (queueDepthFailing) {
            queueDepthFailing = false;
            logger.info('SQS queue depth readable again', { event: 'metrics.queue_depth.recovered', queue: 'tracking' });
        }
        return attributes;
    },
    onError: (error) => {
        if (queueDepthFailing) return;
        queueDepthFailing = true;
        logger.warn('Could not read SQS queue depth', { event: 'metrics.queue_depth.failed', queue: 'tracking', error });
    },
});


let shuttingDown = false;
let metricsServer;

async function main() {

    await connectToPostgres();
    logger.info('Tracking worker database connected', { event: 'db.connected' });
    
    metricsServer = await startMetricsServer(METRICS_PORT);
    logger.info('Worker metrics listening', { event: 'metrics.started', port: metricsServer.port });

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
            await metricsServer.close();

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

    await metricsServer?.close();
    await disconnectFromPostgres()
    process.exitCode = 1;
})
