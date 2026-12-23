import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    ensurePostgresDatabaseExists,
    postgresPool,
} from '../src/core/config/postgres.js';

import { logger } from '../src/core/observability/logger.js';
import { config } from '../src/core/config/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '../migrations');

async function runMigrations() {
    // 1. Ensure the configured database exists.
    await ensurePostgresDatabaseExists(config.postgres.database);

    // 2. Connect only after database creation.
    const client = await postgresPool.connect();

    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version VARCHAR(255) PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);

        const { rows } = await client.query(
            'SELECT version FROM schema_migrations'
        );

        const applied = new Set(rows.map((row) => row.version));

        const files = (await fs.readdir(MIGRATIONS_DIR))
            .filter((file) => file.endsWith('.sql'))
            .sort();

        for (const file of files) {
            if (applied.has(file)) {
                logger.info(`Skipping already applied: ${file}`);
                continue;
            }

            const filePath = path.join(MIGRATIONS_DIR, file);
            const sql = await fs.readFile(filePath, 'utf8');

            logger.info(`Applying migration: ${file}`);

            await client.query('BEGIN');

            try {
                await client.query(sql);

                await client.query(
                    'INSERT INTO schema_migrations (version) VALUES ($1)',
                    [file]
                );

                await client.query('COMMIT');

                logger.info(`Successfully applied: ${file}`);
            } catch (error) {
                await client.query('ROLLBACK');

                logger.error(`Failed on migration ${file}:`, error);
                throw error;
            }
        }
    } finally {
        client.release();
    }
}

async function main() {
    try {
        await runMigrations();
        logger.info('All PostgreSQL migrations completed.');
    } catch (error) {
        logger.error('PostgreSQL migration failed:', error);
        process.exitCode = 1;
    } finally {
        await postgresPool.end();
    }
}

main();