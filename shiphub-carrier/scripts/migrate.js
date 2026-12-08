
import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config/env.js';
import { logger } from '../../shiphub-api/lib/logger.js';

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const migrationsDir = resolve(__dirname, '../migrations');

async function runMigrations() {
    const client = new Client({
        connectionString: config.postgresUri,
        application_name: 'mockcarrier-migrate',
    });

    try {
        await client.connect();

        logger.info('Connected to carrier PostgreSQL database');

        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                filename VARCHAR(255) NOT NULL UNIQUE,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);

        // Prevent two migration runners from applying migrations together.
        await client.query(`
            SELECT pg_advisory_lock(781234567);
        `);

        const files = (await readdir(migrationsDir))
            .filter((file) => /^\d+_.+\.sql$/.test(file))
            .sort();

        const appliedResult = await client.query(
            'SELECT filename FROM schema_migrations'
        );

        const applied = new Set(
            appliedResult.rows.map((row) => row.filename)
        );

        for (const filename of files) {
            if (applied.has(filename)) {
                logger.warn(`Skipping ${filename}`);
                continue;
            }

            const filePath = resolve(migrationsDir, filename);

            if (dirname(filePath) !== migrationsDir) {
                throw new Error(`Invalid migration path: ${filename}`);
            }

            const sql = await readFile(filePath, 'utf8');

            logger.warn(`Applying ${filename}`);

            await client.query('BEGIN');

            try {
                await client.query(sql);

                await client.query(
                    `INSERT INTO schema_migrations (filename)
                     VALUES ($1)`,
                    [basename(filename)]
                );

                await client.query('COMMIT');

                logger.info(`Applied ${filename}`);
            } catch (error) {
                await client.query('ROLLBACK');
                throw new Error(
                    `Migration failed: ${filename}: ${error.message}`,
                    { cause: error }
                );
            }
        }

        logger.info('All carrier migrations completed successfully');
    } finally {
        try {
            await client.query('SELECT pg_advisory_unlock(781234567)');
        } catch {
            // Connection may already be unavailable.
        }

        await client.end();
    }
}

runMigrations().catch((error) => {
    logger.error('Carrier migration failed:', error);
    process.exitCode = 1;
});
