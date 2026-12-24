
import dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = resolve(__dirname, '../../.env');

if (existsSync(envPath)) {
    dotenv.config({ path: envPath });
}

export class ConfigValidationError extends Error {
    constructor(errors) {
        super(`Invalid configuration:\n${errors.map((item) => `- ${item}`).join('\n')}`);
        this.name = 'ConfigValidationError';
        this.errors = errors;
    }
}

function readSecretFile(name, filePath, errors) {
    try {
        const value = readFileSync(resolve(filePath), 'utf8').trim();

        if (!value) {
            errors.push(`${name}: secret file is empty`);
        }

        return value;
    } catch {
        errors.push(`${name}: configured secret file could not be read`);
        return '';
    }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

function isLocalHost(hostname) {
    return LOCAL_HOSTS.has(String(hostname || '').toLowerCase());
}

function hostOf(url) {
    try {
        return new URL(url).hostname;
    } catch {
        return '';
    }
}

// PostgreSQL TLS. PGSSLMODE uses libpq's names, but only two are accepted:
// - disable: plain TCP, for the compose postgres on a laptop (the default)
// - verify-full: TLS; the server certificate must chain to PGSSLROOTCERT
//   (the AWS RDS CA bundle) and match the host name
// Production accepts only verify-full, so a task definition that forgets it
// stops at start-up instead of sending the password in clear text.
const PG_SSL_MODES = ['disable', 'verify-full'];

function postgresSsl(source, isProd, errors) {
    const raw = String(source.PGSSLMODE ?? '').trim().toLowerCase();
    const mode = raw || 'disable';
    if (!PG_SSL_MODES.includes(mode)) {
        errors.push(`PGSSLMODE: must be one of ${PG_SSL_MODES.join(', ')}`);
        return { mode, ssl: false };
    }
    if (isProd && mode !== 'verify-full') {
        errors.push('PGSSLMODE: production refuses an unencrypted PostgreSQL connection; set PGSSLMODE=verify-full and PGSSLROOTCERT to the AWS RDS CA bundle');
        return { mode, ssl: false };
    }
    if (mode === 'disable') return { mode, ssl: false };

    const caPath = String(source.PGSSLROOTCERT ?? '').trim();
    if (!caPath) {
        errors.push('PGSSLROOTCERT: required when PGSSLMODE=verify-full (path to the AWS RDS CA bundle)');
        return { mode, ssl: false };
    }
    let ca;
    try {
        ca = readFileSync(resolve(caPath), 'utf8');
    } catch {
        errors.push(`PGSSLROOTCERT: could not read the CA bundle at ${caPath}`);
        return { mode, ssl: false };
    }
    if (!ca.includes('-----BEGIN CERTIFICATE-----')) {
        errors.push(`PGSSLROOTCERT: ${caPath} is not a PEM certificate bundle`);
        return { mode, ssl: false };
    }
    // rejectUnauthorized also makes Node check that the certificate's name
    // matches PGHOST (pg passes the host as the TLS servername).
    return { mode, ssl: { ca, rejectUnauthorized: true } };
}

export function loadConfig({ source = process.env } = {}) {
    const errors = [];
    const sources = {};

    function secret(name, minLength = 1, { required = true } = {}) {
        const fileVariable = `${name}_FILE`;
        let value = '';

        if (source[fileVariable]) {
            sources[name] = 'secret file';
            value = readSecretFile(name, source[fileVariable], errors);
        } else if (source[name] !== undefined && String(source[name]).trim()) {
            sources[name] = 'env';
            value = String(source[name]).trim();
        } else {
            sources[name] = 'missing';
        }

        if (required && !value) {
            errors.push(`${name}: required; provide ${name} or ${fileVariable}`);
        } else if (value && value.length < minLength) {
            errors.push(`${name}: must contain at least ${minLength} characters`);
        }

        return value;
    }

    function integer(name, fallback, { min = 1, max = 65535 } = {}) {
        const raw = source[name];

        if (raw === undefined || String(raw).trim() === '') {
            sources[name] = 'default';
            return fallback;
        }

        const value = Number(raw);

        if (!Number.isSafeInteger(value) || value < min || value > max) {
            errors.push(`${name}: must be a whole number from ${min} to ${max}`);
            return fallback;
        }

        sources[name] = 'env';
        return value;
    }

    function string(name, fallback) {
        const raw = source[name];

        if (raw === undefined) {
            sources[name] = 'default';
            return fallback;
        }

        if (typeof raw !== 'string' || !raw.trim()) {
            errors.push(`${name}: must be a non-empty string`);
            return fallback;
        }

        sources[name] = 'env';
        return raw.trim();
    }

    function boolean(name, fallback) {
        const raw = source[name];

        if (raw === undefined || String(raw).trim() === '') {
            sources[name] = 'default';
            return fallback;
        }

        const value = String(raw).trim().toLowerCase();

        if (!['true', 'false'].includes(value)) {
            errors.push(`${name}: must be true or false`);
            return fallback;
        }

        sources[name] = 'env';
        return value === 'true';
    }

    function enumValue(name, fallback, allowed) {
        const value = string(name, fallback).toLowerCase();

        if (!allowed.includes(value)) {
            errors.push(`${name}: must be one of ${allowed.join(', ')}`);
            return fallback;
        }

        return value;
    }

    // --------------------------------------------------
    // Application
    // --------------------------------------------------

    const nodeEnv = enumValue('NODE_ENV', 'development', ['development', 'test', 'production']);
    const isProd = nodeEnv === 'production';

    // Production refuses to start on a compose default or a localhost address
    // (deploy/README.md, "Fail fast").
    function requireProductionAddress(name, hostname, explicit) {
        if (!isProd) return;
        if (!explicit) {
            errors.push(`${name}: required in production; the local default is not used`);
        } else if (isLocalHost(hostname)) {
            errors.push(`${name}: points at ${hostname}; production cannot use a local address`);
        }
    }

    const host = string('HOST', '0.0.0.0');
    const port = integer('PORT', 4000);
    const logLevel = enumValue('LOG_LEVEL', 'info', [
        'debug',
        'info',
        'warn',
        'error',
    ]);

    const apiUrl = string('API_URL', `http://localhost:${port}`).replace(/\/$/, '');

    const shutdownGraceMs = integer('SHUTDOWN_GRACE_MS', 8000, {
        min: 1000,
        max: 30000,
    });

    // --------------------------------------------------
    // Carrier API authentication
    // --------------------------------------------------

    const mockExpressApiKey = secret('MOCK_EXPRESS_API_KEY', 24);
    const swiftPostApiKey = secret('SWIFT_POST_API_KEY', 24);

    // --------------------------------------------------
    // PostgreSQL
    // --------------------------------------------------

    let pgHost = '';
    let pgPort = 5432;
    let pgDatabase = '';
    let pgUser = '';
    let pgPassword = '';

    let postgresUri = source.POSTGRES_URI?.trim() || '';

    if (!postgresUri) {
        pgHost = string('PGHOST', 'postgres');
        pgPort = integer('PGPORT', 5432);
        pgDatabase = string('CARRIER_PGDATABASE', 'mock_carrier');
        pgUser = string('PG_ROOT_USER', 'shiphub');
        pgPassword = secret('PG_ROOT_PASS', 8);

        if (pgPassword) {
            postgresUri =
                `postgresql://${encodeURIComponent(pgUser)}:` +
                `${encodeURIComponent(pgPassword)}@${pgHost}:${pgPort}/` +
                `${encodeURIComponent(pgDatabase)}`;

            sources.POSTGRES_URI = 'composed';
        }
    } else {
        sources.POSTGRES_URI = 'env';

        try {
            const parsed = new URL(postgresUri);

            if (
                !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
                !parsed.hostname ||
                !parsed.pathname.replace(/^\//, '')
            ) {
                errors.push('POSTGRES_URI: invalid PostgreSQL connection URI');
            } else {
                pgHost = parsed.hostname;
                pgPort = Number(parsed.port) || 5432;
                pgDatabase = decodeURIComponent(parsed.pathname.slice(1));
                pgUser = decodeURIComponent(parsed.username);
                pgPassword = decodeURIComponent(parsed.password);
            }
        } catch {
            errors.push('POSTGRES_URI: invalid PostgreSQL connection URI');
        }
    }

    if (sources.POSTGRES_URI === 'env') {
        requireProductionAddress('POSTGRES_URI', pgHost, true);
    } else {
        requireProductionAddress('PGHOST', pgHost, sources.PGHOST === 'env');
    }

    const pgSsl = postgresSsl(source, isProd, errors);

    requireProductionAddress('API_URL', hostOf(apiUrl), sources.API_URL === 'env');

    // --------------------------------------------------
    // Tracking worker
    // --------------------------------------------------

    const tracking = {
        enabled: boolean('TRACKING_WORKER_ENABLED', true),

        pollIntervalMs: integer('TRACKING_POLL_INTERVAL_MS', 3000, {
            min: 250,
            max: 60000,
        }),

        concurrency: integer('TRACKING_WORKER_CONCURRENCY', 5, {
            min: 1,
            max: 50,
        }),

        maxAttempts: integer('TRACKING_MAX_ATTEMPTS', 5, {
            min: 1,
            max: 20,
        }),

        // Demo mode: every shipment takes the happy path to DELIVERED, one
        // step every demoDelayMs. Off by default; turned on for the AWS
        // verification run so the journey can wait for DELIVERED
        // (deploy/verification-levels.md, level 3).
        demoMode: boolean('TRACKING_DEMO_MODE', false),

        demoDelayMs: integer('TRACKING_DEMO_DELAY_MS', 5000, {
            min: 250,
            max: 60000,
        }),
    };

    // --------------------------------------------------
    // Webhook delivery
    // --------------------------------------------------

    const webhookEnabled = boolean('WEBHOOK_ENABLED', false);

    const webhookUrl = string('SHIPHUB_WEBHOOK_URL', '');

    // One secret per carrier, matching what shiphub-api verifies.
    const mockExpressWebhookSecret = secret('MOCK_EXPRESS_WEBHOOK_SECRET', 24, {
        required: webhookEnabled,
    });
    const swiftPostWebhookSecret = secret('SWIFT_POST_WEBHOOK_SECRET', 24, {
        required: webhookEnabled,
    });

    if (webhookEnabled) {
        try {
            const parsed = new URL(webhookUrl);

            if (!['http:', 'https:'].includes(parsed.protocol)) {
                errors.push('SHIPHUB_WEBHOOK_URL: must use HTTP or HTTPS');
            }

            requireProductionAddress('SHIPHUB_WEBHOOK_URL', parsed.hostname, true);
        } catch {
            errors.push('SHIPHUB_WEBHOOK_URL: invalid URL');
        }
    }

    const webhook = {
        enabled: webhookEnabled,
        url: webhookUrl,
        secrets: {
            MOCK_EXPRESS: mockExpressWebhookSecret,
            SWIFT_POST: swiftPostWebhookSecret,
        },

        timeoutMs: integer('WEBHOOK_TIMEOUT_MS', 10000, {
            min: 1000,
            max: 60000,
        }),

        pollIntervalMs: integer('WEBHOOK_POLL_INTERVAL_MS', 3000, {
            min: 250,
            max: 60000,
        }),

        concurrency: integer('WEBHOOK_WORKER_CONCURRENCY', 5, {
            min: 1,
            max: 50,
        }),

        maxAttempts: integer('WEBHOOK_MAX_ATTEMPTS', 8, {
            min: 1,
            max: 20,
        }),
    };

    // --------------------------------------------------
    // Fail fast
    // --------------------------------------------------

    if (errors.length > 0) {
        throw new ConfigValidationError(errors);
    }

    return {
        nodeEnv,
        isProd,
        host,
        port,
        logLevel,
        apiUrl,
        shutdownGraceMs,

        carriers: {
            mockExpress: {
                apiKey: mockExpressApiKey,
            },
            swiftPost: {
                apiKey: swiftPostApiKey,
            },
        },

        postgresUri,

        postgres: {
            host: pgHost,
            port: pgPort,
            database: pgDatabase,
            user: pgUser,
            password: pgPassword,
            sslMode: pgSsl.mode,
            ssl: pgSsl.ssl,
        },

        tracking,
        webhook,

        sources,
    };
}

export const config = loadConfig();
