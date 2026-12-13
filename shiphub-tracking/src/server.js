import { connectToPostgres, disconnectFromPostgres } from "./config/postgres.js";
import { logger } from "./lib/logger.js";
import app from "./app.js";
import { env } from "./config/env.js";
import { initMetrics } from "./lib/metrics.js";

initMetrics(process.env.SERVICE_NAME || 'shiphub-tracking');

const PORT = Number(env.port) || 3001;
const HOST = env.host || "0.0.0.0";

async function start() {

    await connectToPostgres();

    logger.info('Tracking database connected', { event: 'db.connected' });

    if (!env.apiInternalKey) {
        logger.warn('INTERNAL_API_KEY is not set; /internal/v1 will reject every request');
    }

    const server = app.listen(PORT, HOST, () => {
        const address = server.address();
        const activePort = typeof address === 'object' && address ? address.port : PORT;
        logger.info('Tracking service listening', { event: 'service.started', host: HOST, port: activePort });
    });

    let shuttingDown = false;
    
    async function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info('Shutdown requested; draining connections', { event: 'service.stopping', signal });

        const forceTimer = setTimeout(() => {
            logger.error('Shutdown took too long; forcing exit', { event: 'service.stop.forced', graceMs: env.shutdownGraceMs });
            process.exit(1);
        }, env.shutdownGraceMs);
        forceTimer.unref();

        server.close(async (error) => {
            if (error) logger.error('Error while closing HTTP server', { event: 'service.stop.failed', error });
            try {
                await  disconnectFromPostgres();
            } catch (disconnectError) {
                logger.error('Error while closing database connections', { event: 'db.disconnect.failed', error: disconnectError });
            } finally {
                clearTimeout(forceTimer);
                process.exitCode = error ? 1 : 0;
            }
        });

        server.closeIdleConnections?.();
    }
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch(async (error) => {
    logger.error('Tracking service failed to start', { event: 'service.start.failed', error });
    await  disconnectFromPostgres();
    process.exitCode = 1;
});
