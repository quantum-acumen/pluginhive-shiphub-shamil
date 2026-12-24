import app from "./app.js";
import { connectToPostgres, disconnectFromPostgres, ensurePostgresDatabaseExists } from "./config/postgres.js"
import { logger } from "./shared/logger.js"
import { config } from "./config/env.js";
import { initMetrics } from "./shared/metrics.js";

let server;
let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;

    shuttingDown = true;

    logger.info("API shutdown requested", { signal });

    try {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((error) => {
                    if (error) reject(error);
                    else resolve();
                });
            });
        }

        await disconnectFromPostgres();

        process.exitCode = 0;
    } catch (error) {
        logger.error("API shutdown failed", { error });

        process.exitCode = 1;
    }
}

async function main() {
    initMetrics("shiphub-carrier");

    await ensurePostgresDatabaseExists(config.postgres.database)
    await connectToPostgres();

    server = app.listen(config.port, () => {
        logger.info("Carrier API started", {
            port: config.port
        });
    });

    process.once("SIGINT", () => void shutdown("SIGINT"));
    process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch(async (error) => {
    logger.error("Carrier API startup failed", { event: "service.start.failed", error });

    await disconnectFromPostgres().catch(() => {});

    process.exitCode = 1;
});