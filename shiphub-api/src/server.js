import http from "node:http";
import { logger } from "./core/observability/logger.js";
import { connectToMongoDb, disconnectFromMongodb } from "./core/config/mongodb.js";
import { connectToPostgres, disconnectFromPostgres } from "./core/config/postgres.js";
import { config } from "./core/config/config.js";
import { createApp } from "./app.js";
import { initSocket } from "./core/config/socket.js";
import { authenticateSocket } from "./modules/auth/index.js";
import { registerSocketHandlers } from "./sockets/index.js";
import { initMetrics, primeBusinessSeries } from "./core/observability/metrics.js";

initMetrics(process.env.SERVICE_NAME || 'shiphub-api');
primeBusinessSeries('api');

const PORT = Number(config.port) || 3000;
const HOST = config.host || "0.0.0.0";

async function start() {
    await Promise.all([connectToMongoDb(), connectToPostgres()]);

    logger.info('Databases connected', { event: 'db.connected' });

    const app = createApp();
    const server = http.createServer(app);
    const io = initSocket(server, { authenticateSocket, registerSocketHandlers });

    server.on('error', async (error) => {
        logger.error('Could not start HTTP server', { event: 'service.start.failed', host: HOST, port: PORT, error });
        try {
            await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
        } catch (disconnectError) {
            logger.error('Error while closing database connections', { event: 'db.disconnect.failed', error: disconnectError });
        }
        process.exitCode = 1;
    });

    server.listen(PORT, HOST, () => {
        const address = server.address();
        const activePort = typeof address === 'object' && address ? address.port : PORT;
        logger.info('ShipHub API listening', { event: 'service.started', host: HOST, port: activePort });
    });

    let shuttingDown = false;

    async function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info('Shutdown requested; draining connections', { event: 'service.stopping', signal });

        const forceTimer = setTimeout(() => {
            logger.error('Shutdown took too long; forcing exit', { event: 'service.stop.forced', graceMs: config.shutdownGraceMs });
            process.exit(1);
        }, config.shutdownGraceMs);
        forceTimer.unref();

        io.close();

        server.close(async (error) => {
            if (error) logger.error('Error while closing HTTP server', { event: 'service.stop.failed', error });
            try {
                await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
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
    logger.error('ShipHub API failed to start', { event: 'service.start.failed', error });
    await Promise.allSettled([disconnectFromMongodb(), disconnectFromPostgres()]);
    process.exitCode = 1;
});
