import { logger } from "./libs/logger.js";
import { connectToMongoDb, disconnectFromMongodb } from "./config/mongodb.js";
import { connectToPostgres, disconnectFromPostgres } from "./config/postgres.js";
import { config } from "./config/config.js";
import { createApp } from "./app.js";

const PORT = Number(config.port) || 3000;
const HOST = config.host || "0.0.0.0";

async function start() {
    await Promise.all([connectToMongoDb(), connectToPostgres()]);
    // Ensure indexes exist before accepting API traffic.

    logger.info("Databased are connected succesfully.")

    const app = createApp();

    const server = app.listen(config.port, config.host, () => {
        const address = server.address();
        const activePort = typeof address === 'object' && address ? address.port : config.port;
        logger.info(`ShipHub API listening on ${config.host}:${activePort}`);
    });

    let shuttingDown = false;

    async function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info(`${signal} received; stop accepting requests and drain active connections`);

        const forceTimer = setTimeout(() => {
            logger.error(`Shutdown exceeded ${config.shutdownGraceMs}ms; forcing process exit`);
            process.exit(1);
        }, config.shutdownGraceMs);
        forceTimer.unref();

        server.close(async (error) => {
            if (error) logger.error('Error while closing HTTP server', error);
            try {
            await Promise.all([disconnectFromDatabase(), disconnectFromPostgres()]);
            } catch (disconnectError) {
            logger.error('Error while closing database connections', disconnectError);
            } finally {
            clearTimeout(forceTimer);
            process.exitCode = error ? 1 : 0;
            }
        });
        server.closeIdleConnections?.();
    }

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));

    server.on('error', async (error) => {
        logger.error(`Could not start on ${config.host}:${config.port}`, error);
        try {
        await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
        } catch (disconnectError) {
        logger.error('Error while closing database connections', disconnectError);
        }
        process.exitCode = 1;
    });

    server.listen(PORT, HOST, () => {
    logger.info(`Server running successfully on http://${HOST}:${PORT}`);
    });
}

start().catch(async (error) => {
    logger.error(`Starting Shiphub is failed: ${error.message}`, error);
    await Promise.allSettled([disconnectFromMongodb(), disconnectFromPostgres()]);
    process.exitCode = 1;
});