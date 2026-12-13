import { connectToPostgres, disconnectFromPostgres } from "./config/postgres.js";
import { logger } from "./lib/logger.js";
import app from "./app.js";
import { env } from "./config/env.js";

const PORT = Number(env.port) || 3001;
const HOST = env.host || "0.0.0.0";

async function start() {

    await connectToPostgres();

    logger.info("Tracking DB connected succefully");

    if (!env.apiInternalKey) {
        logger.warn('INTERNAL_API_KEY is not set; /internal/v1 will reject every request');
    }

    const server = app.listen(PORT, HOST, () => {
        const address = server.address();
        const activePort = typeof address === 'object' && address ? address.port : PORT;
        logger.info(`Tracking service listening on http://${HOST}:${activePort}`);
    });

    let shuttingDown = false;
    
    async function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info(`${signal} received; stop accepting requests and drain active connections`);

        const forceTimer = setTimeout(() => {
            logger.error(`Shutdown exceeded ${env.shutdownGraceMs}ms; forcing process exit`);
            process.exit(1);
        }, env.shutdownGraceMs);
        forceTimer.unref();

        server.close(async (error) => {
            if (error) logger.error('Error while closing HTTP server', error);
            try {
                await  disconnectFromPostgres();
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
}

start().catch(async (error) => {
    logger.error(`Starting Tracking api failed: ${error.message}`, error);
    await  disconnectFromPostgres();
    process.exitCode = 1;
});
