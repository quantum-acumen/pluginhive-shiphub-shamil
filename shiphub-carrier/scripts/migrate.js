import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    ensurePostgresDatabaseExists,
    getPostgresPool,
    disconnectFromPostgres,
} from '../src/config/postgres.js';

import { logger } from '../src/shared/logger.js';
import { config } from '../src/config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '../migrations');

const MIGRATION_LOCK_ID = 748392;

async function runMigrations() {
    const database = config.postgres.database;

    // 1. Ensure the database exists.
    await ensurePostgresDatabaseExists(database);

    // 2. Use the same pool configuration as the application.
    const pool = getPostgresPool(database);

    // 3. Acquire a dedicated connection for the entire migration process.
    const client = await pool.connect();

    let lockAcquired = false;

    try {
        // Prevent concurrent migration processes.
        await client.query(
            'SELECT pg_advisory_lock($1)',
            [MIGRATION_LOCK_ID]
        );

        lockAcquired = true;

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
        if (lockAcquired) {
            try {
                await client.query(
                    'SELECT pg_advisory_unlock($1)',
                    [MIGRATION_LOCK_ID]
                );
            } catch (error) {
                logger.error('Failed to release migration lock:', error);
            }
        }

        client.release();
    }
}

async function main() {
    try {
        logger.info('Starting mock-carrier PostgreSQL migrations', {
            host: config.postgres.host,
            port: config.postgres.port,
            database: config.postgres.database,
            user: config.postgres.user,
            passwordConfigured: Boolean(config.postgres.password),
        });

        await runMigrations();

        logger.info('All mock-carrier PostgreSQL migrations completed.');
    } catch (error) {
        logger.error('Mock-carrier PostgreSQL migration failed:', error);
        process.exitCode = 1;
    } finally {
        await disconnectFromPostgres();
    }
}

main();