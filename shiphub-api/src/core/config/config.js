 import dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const nodeEnv = process.env.NODE_ENV || 'development';

const envPath = fileURLToPath(
    new URL(`../../../../env/${nodeEnv}.env`, import.meta.url)
);

if (existsSync(envPath)) {
    dotenv.config({
        path: envPath,
        override: false,
    });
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
        if (!value) errors.push(`${name}: secret file is empty`);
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

    function boolean(name, fallback) {
        const raw = source[name];

        if (raw === undefined) {
            sources[name] = 'default';
            return fallback;
        }

        if (typeof raw === 'boolean') {
            sources[name] = 'env';
            return raw;
        }

        const value = String(raw).trim().toLowerCase();

        if (['true', '1', 'yes'].includes(value)) {
            sources[name] = 'env';
            return true;
        }

        if (['false', '0', 'no'].includes(value)) {
            sources[name] = 'env';
            return false;
        }

        errors.push(`${name}: must be true or false`);
        return fallback;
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

    function enumValue(name, fallback, allowed) {
        const value = string(name, fallback).toLowerCase();
        if (!allowed.includes(value)) {
            errors.push(`${name}: must be one of ${allowed.join(', ')}`);
            return fallback;
        }
        return value;
    }

    const nodeEnv = enumValue(
        'NODE_ENV',
        'development',
        ['development', 'test', 'production']
    );

    const rawWebOrigin = string('WEB_ORIGIN', 'http://localhost:5173');

    const isProd = nodeEnv === 'production';

    // Production refuses to start on a compose default or a localhost address
    // (deploy/README.md, "Fail fast"). In AWS a missing PGHOST would otherwise
    // fall back to "postgres" and fail later with a confusing DNS error.
    function requireProductionAddress(name, hostname, explicit) {
        if (!isProd) return;
        if (!explicit) {
            errors.push(`${name}: required in production; the local default is not used`);
        } else if (isLocalHost(hostname)) {
            errors.push(`${name}: points at ${hostname}; production cannot use a local address`);
        }
    }

    let webOrigin = '';

    if (!rawWebOrigin) {
        errors.push('WEB_ORIGIN: is required');
    } else {
        try {
            const parsedOrigin = new URL(rawWebOrigin);

            if (!['http:', 'https:'].includes(parsedOrigin.protocol)) {
                errors.push('WEB_ORIGIN: must use HTTP or HTTPS');
            }

            if (isProd && parsedOrigin.protocol !== 'https:') {
                errors.push('WEB_ORIGIN: must use HTTPS in production');
            }

            if (
                parsedOrigin.username ||
                parsedOrigin.password ||
                parsedOrigin.pathname !== '/' ||
                parsedOrigin.search ||
                parsedOrigin.hash
            ) {
                errors.push(
                    'WEB_ORIGIN: must be an origin only, without credentials, path, query, or fragment'
                );
            }

            requireProductionAddress('WEB_ORIGIN', parsedOrigin.hostname, sources.WEB_ORIGIN === 'env');

            webOrigin = parsedOrigin.origin;
        } catch {
            errors.push(
                'WEB_ORIGIN: must be a valid absolute HTTP(S) origin'
            );
        }
    }

    const host = string('HOST', '0.0.0.0');
    const port = integer('PORT', 3000);
    const logLevel = enumValue('LOG_LEVEL', 'info', ['debug', 'info', 'warn', 'error']);
    const apiUrl = string('API_URL', `http://api:${port}`).replace(/\/$/, '');
    const shutdownGraceMs = integer('SHUTDOWN_GRACE_MS', 8000, { min: 1000, max: 30000 });

    // PostgreSQL: supports either explicit POSTGRES_URI or separate PG* + PG_ROOT_PASS_FILE
    let pgHost = '';
    let pgPort = 5432;
    let pgDb = '';
    let pgUser = '';
    let pgPass = '';
    let postgresUri = source.POSTGRES_URI?.trim() || '';
    
    const jwtSecret = secret('JWT_SECRET', 24);

    if (!postgresUri) {
        pgHost = string('PGHOST', 'postgres');
        pgPort = integer('PGPORT', 5432);
        pgDb = string('PGDATABASE', 'shiphub');
        pgUser = string('PG_ROOT_USER', 'shiphub');
        pgPass = secret('PG_ROOT_PASS', 8);

        if (pgPass) {
            postgresUri = `postgresql://${encodeURIComponent(pgUser)}:${encodeURIComponent(pgPass)}@${pgHost}:${pgPort}/${pgDb}`;
            sources.POSTGRES_URI = 'composed';
        }
    } else {
            sources.POSTGRES_URI = 'env';
        try {
            const parsed = new URL(postgresUri);
            pgHost = parsed.hostname;
            pgPort = Number(parsed.port) || 5432;
            pgDb = parsed.pathname.replace(/^\//, '');
            pgUser = decodeURIComponent(parsed.username);
            pgPass = decodeURIComponent(parsed.password);
        } catch {
            errors.push('POSTGRES_URI: invalid PostgreSQL connection URI');
        }
    }

    if (postgresUri && !/^postgres(?:ql)?:\/\/[^:]+:[^@]+@[^:/]+:\d+\/.+$/.test(postgresUri)) {
        errors.push('POSTGRES_URI: invalid PostgreSQL connection URI');
    }

    if (sources.POSTGRES_URI === 'env') {
        requireProductionAddress('POSTGRES_URI', pgHost, true);
    } else {
        requireProductionAddress('PGHOST', pgHost, sources.PGHOST === 'env');
    }

    const pgSsl = postgresSsl(source, isProd, errors);

    // MongoDB: supports either explicit MONGODB_URI or separate MONGO* + MONGO_ROOT_PASS_FILE
    let mongodbUri = source.MONGODB_URI?.trim() || '';
    if (mongodbUri) {
        sources.MONGODB_URI = 'env';
        requireProductionAddress('MONGODB_URI', hostOf(mongodbUri), true);
    } else {
        const mongoHost = string('MONGO_HOST', 'mongo');
        requireProductionAddress('MONGO_HOST', mongoHost, sources.MONGO_HOST === 'env');
        const mongoPort = integer('MONGO_PORT', 27017);
        const mongoDb = string('MONGO_DB', 'shiphub');
        const mongoUser = string('MONGO_ROOT_USER', 'admin');
        const mongoPass = secret('MONGO_ROOT_PASS', 8);

        if (mongoPass) {
            mongodbUri = `mongodb://${encodeURIComponent(mongoUser)}:${encodeURIComponent(mongoPass)}@${mongoHost}:${mongoPort}/${mongoDb}?authSource=admin`;
            sources.MONGODB_URI = 'composed';
        }
    }

    if (mongodbUri) {
        try {
        const parsed = new URL(mongodbUri);
        if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) || !parsed.hostname) {
            errors.push('MONGODB_URI: invalid MongoDB connection URI');
        }
        } catch {
        errors.push('MONGODB_URI: invalid MongoDB connection URI');
        }
    }

    // Carrier integrations
    const mockExpressUrl = string(
        'MOCK_EXPRESS_URL',
        'http://shiphubcarrier:4000/mock-express'
    ).replace(/\/$/, '');

    const swiftPostUrl = string(
        'SWIFT_POST_URL',
        'http://shiphubcarrier:4000/swift-post'
    ).replace(/\/$/, '');

    const mockExpressApiKey = secret('MOCK_EXPRESS_API_KEY', 24);
    const swiftPostApiKey = secret('SWIFT_POST_API_KEY', 24);

    const webhookEnabled = boolean('WEBHOOK_ENABLED', true);

    const mockExpressWebhookSecret = secret(
        'MOCK_EXPRESS_WEBHOOK_SECRET',
        24,
        { required: webhookEnabled }
    );

    const swiftPostWebhookSecret = secret(
        'SWIFT_POST_WEBHOOK_SECRET',
        24,
        { required: webhookEnabled }
    );

    const carrierTimeoutMs = integer('CARRIER_TIMEOUT_MS', 3000, {
        min: 500,
        max: 30000,
    });

    const circuitBreaker = {
        threshold: integer('CARRIER_BREAKER_THRESHOLD', 3, {
            min: 1,
            max: 20,
        }),

        cooldownMs: integer('CARRIER_BREAKER_COOLDOWN_MS', 30000, {
            min: 1000,
            max: 300000,
        }),
    };

    // Optional: on a laptop they come from Docker secrets; in AWS the SDK uses
    // the ECS task role, so production refuses static keys altogether.
    const awsAccessKey = secret('AWS_ACCESS_KEY_ID', 1, { required: false });
    const awsSecretKey = secret('AWS_SECRET_ACCESS_KEY', 1, { required: false });
    if (isProd && (awsAccessKey || awsSecretKey)) {
        errors.push('AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY: must not be set in production; the ECS task role provides credentials');
    }
    const awsRegion = secret('AWS_REGION');
    const shipmentWebhookQueueUrl = secret('SHIPMENT_WEBHOOK_QUEUE_URL');
    const shipmentLabelBucketUrl = secret('S3_SHIPMENT_LABELS_BUCKET');

    const trackingQueueUrl = secret('SHIPMENT_TRACKING_QUEUE_URL', 1, { required: false });

    const apiInternalKey = secret('INTERNAL_API_KEY')

    const redisUrl = (source.REDIS_URL ?? '').trim();
    // Optional seller shipment search. Unset = search falls back to Postgres.
    const opensearchUrl = (source.OPENSEARCH_URL ?? '').trim().replace(/\/$/, '');
    const trackingCacheTtlSeconds = integer('TRACKING_CACHE_TTL_SECONDS', 60, { min: 5, max: 3600 });
    const rateCacheTtlSeconds = integer('RATE_CACHE_TTL_SECONDS', 300, { min: 5, max: 900 });
   
    const trackingServiceUrl = string('TRACKING_SERVICE_URL', 'http://tracking-api:3001').replace(/\/$/, '');
    const trackingServiceTimeoutMs = integer('TRACKING_SERVICE_TIMEOUT_MS', 1500, {
        min: 100,
        max: 10000,
    });

    const authPrivateKey =secret('AUTH_PRIVATE_KEY')

    // Optional or defaulted addresses: allowed to be set, never to localhost in production.
    for (const [name, url] of [
        ['MOCK_EXPRESS_URL', mockExpressUrl],
        ['SWIFT_POST_URL', swiftPostUrl],
        ['TRACKING_SERVICE_URL', trackingServiceUrl],
        ['REDIS_URL', redisUrl],
        ['OPENSEARCH_URL', opensearchUrl],
    ]) {
        if (url) requireProductionAddress(name, hostOf(url), true);
    }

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
        graphqlUrl: `${apiUrl}/graphql`,
        mongodbUri,
        postgresUri,
        postgres: {
            host: pgHost,
            port: pgPort,
            database: pgDb,
            user: pgUser,
            password: pgPass,
            sslMode: pgSsl.mode,
            ssl: pgSsl.ssl,
        },
        jwtSecret,
        shutdownGraceMs,
        mockExpressUrl,
        swiftPostUrl,
        mockExpressApiKey,
        swiftPostApiKey,
        carrierTimeoutMs,
        circuitBreaker,
        mockExpressWebhookSecret: mockExpressWebhookSecret,
        swiftPostWebhookSecret: swiftPostWebhookSecret,
        webOrigin,
        allowedOrigins: [webOrigin],
        aws: {
            awsAccessKey,
            awsSecretKey,
            region: awsRegion,
            shipmentWebhookQueueUrl,
            shipmentLabelBucketUrl,
            trackingQueueUrl,
        },
        redisUrl,
        opensearchUrl,
        trackingCacheTtlSeconds,
        rateCacheTtlSeconds,
        apiInternalKey,
        trackingService: {
            url: trackingServiceUrl,
            timeoutMs: trackingServiceTimeoutMs,
        },
        authPrivateKey,
        sources,
    };
}

export const config = loadConfig();
