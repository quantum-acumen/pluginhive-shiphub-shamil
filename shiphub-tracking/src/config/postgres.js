import pg from 'pg';
import { env } from './env.js';
import { logger } from '../lib/logger.js';

const { Pool, Client } = pg;
const pools = new Map();

function createPool(database) {
  const pool = new Pool({
    host: env.postgres.host,
    port: env.postgres.port,
    database,
    user: env.postgres.user,
    password: env.postgres.password,
    max: env.postgres.max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'shiphub-api',
  });
  pool.on('error', (error) => {
    logger.error('Unexpected PostgreSQL pool error', { event: 'db.pool.error', database, error });
  });
  pools.set(database, pool);
  return pool;
}

export function getPostgresPool(database = env.postgres.database) {
  return pools.get(database) ?? createPool(database);
}

export let postgresPool = getPostgresPool();

export async function connectToPostgres({ database = env.postgres.database } = {}) {
  postgresPool = getPostgresPool(database);
  const client = await postgresPool.connect();
  try {
    await client.query('SELECT 1');
    logger.info('Connected to PostgreSQL', { event: 'db.connected', database });
  } finally {
    client.release();
  }
}

export async function checkPostgresConnection() {
  await postgresPool.query('SELECT 1');
  return true;
}

export async function ensurePostgresDatabaseExists(database) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(database)) {
        throw new Error(
            'PostgreSQL database name contains unsupported characters'
        );
    }

    const client = new Client({
        host: env.postgres.host,
        port: env.postgres.port,

        // Connect to an existing maintenance database.
        database: 'postgres',

        user: env.postgres.user,
        password: env.postgres.password,
        connectionTimeoutMillis: 5000,
    });

    await client.connect();

    try {
        const result = await client.query(
            `
            SELECT 1
            FROM pg_database
            WHERE datname = $1
            `,
            [database]
        );

        if (result.rowCount === 0) {
            try {
                await client.query(
                    `CREATE DATABASE "${database}"`
                );

                logger.info('Created PostgreSQL database', { event: 'db.created', database });
            } catch (error) {
                // Another process may have created it concurrently.
                if (error.code !== '42P04') {
                    throw error;
                }
            }
        } else {
            logger.info('PostgreSQL database already exists', { event: 'db.exists', database });
        }
    } finally {
        await client.end();
    }
}

export async function disconnectFromPostgres() {
  await Promise.all([...pools.values()].map((pool) => pool.end()));
  pools.clear();
  postgresPool = getPostgresPool();
}
