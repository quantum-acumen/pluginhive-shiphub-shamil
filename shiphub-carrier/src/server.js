import app from "./app.js";
import { connectToPostgres, disconnectFromPostgres, ensurePostgresDatabaseExists } from "./config/postgres.js"
import { logger } from "./shared/logger.js"
import { config } from "./config/env.js";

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
        logger.error("API shutdown failed", {
            error: error.message
        });

        process.exitCode = 1;
    }
}

async function main() {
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
    logger.error("Carrier API startup failed", {
        error: error.message
    });

    await disconnectFromPostgres().catch(() => {});

    process.exitCode = 1;
});