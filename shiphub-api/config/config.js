import dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = resolve(__dirname, '../../.env');

// Load .env if present (in Docker, compose injects env vars & /run/secrets/* directly)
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

const DEFAULT_DEV_ORIGINS = [
    'http://localhost:5173', // Vite frontend
    'http://localhost:3000', // Local GraphQL / API testing
    'http://localhost:4000', // Local GraphQL / API testing
];

function parseAllowedOrigins(raw) {
    if (!raw) return DEFAULT_DEV_ORIGINS;

    return raw
        .split(',')
        .map((origin) => origin.trim().replace(/\/$/, '')) // removes accidental trailing slashes
        .filter(Boolean);
}

function readSecretFile(name, filePath, errors) {
    try {
        console.log(name, filePath)
        const value = readFileSync(resolve(filePath), 'utf8').trim();
        if (!value) errors.push(`${name}: secret file is empty`);
        return value;
    } catch {
        errors.push(`${name}: configured secret file could not be read`);
        return '';
    }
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

    function enumValue(name, fallback, allowed) {
        const value = string(name, fallback).toLowerCase();
        if (!allowed.includes(value)) {
            errors.push(`${name}: must be one of ${allowed.join(', ')}`);
            return fallback;
        }
        return value;
    }


    const nodeEnv = string('NODE_ENV', 'development');
    const isProd = nodeEnv === 'production';
    const host = string('HOST', '0.0.0.0');
    const port = integer('PORT', 3000);
    const logLevel = enumValue('LOG_LEVEL', 'info', ['debug', 'info', 'warn', 'error']);
    const apiUrl = string('API_URL', `http://localhost:${port}`).replace(/\/$/, '');
    const shutdownGraceMs = integer('SHUTDOWN_GRACE_MS', 8000, { min: 1000, max: 30000 });

    // PostgreSQL: supports either explicit POSTGRES_URI or separate PG* + PG_ROOT_PASS_FILE
    let pgHost = '';
    let pgPort = 5432;
    let pgDb = '';
    let pgUser = '';
    let pgPass = '';
    let postgresUri = source.POSTGRES_URI?.trim() || '';
    let jwtSecret = source.JWT_SECRET?.trim() || '';

    if(!jwtSecret) {
        jwtSecret = secret('JWT_SECRET', 24)

        if(jwtSecret) {
            sources.JWT_SECRET = 'composed';
        } else {
            errors.push('JWT_SECRET: invalid jwtSecret.');
        }
    }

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

    // MongoDB: supports either explicit MONGODB_URI or separate MONGO* + MONGO_ROOT_PASS_FILE
    let mongodbUri = source.MONGODB_URI?.trim() || '';
    if (!mongodbUri) {
        const mongoHost = string('MONGO_HOST', 'mongo');
        const mongoPort = integer('MONGO_PORT', 27017);
        const mongoDb = string('MONGO_DB', 'shiphub');
        const mongoUser = string('MONGO_ROOT_USER', 'admin');
        const mongoPass = secret('MONGO_ROOT_PASS', 8);

        if (mongoPass) {
            mongodbUri = `mongodb://${encodeURIComponent(mongoUser)}:${encodeURIComponent(mongoPass)}@${mongoHost}:${mongoPort}/${mongoDb}?authSource=admin`;
            sources.MONGODB_URI = 'composed';
        }
    } else {
        sources.MONGODB_URI = 'env';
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

    if (errors.length > 0) {
        throw new ConfigValidationError(errors);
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

    const shiphubWebhookSecret = secret('SHIPHUB_WEBHOOK_SECRET', 24);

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

    const mockCarrierScenario = string('MOCK_CARRIER_SCENARIO', '');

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
        },
        jwtSecret,
        shutdownGraceMs,
        mockExpressUrl,
        swiftPostUrl,
        mockExpressApiKey,
        swiftPostApiKey,
        carrierTimeoutMs,
        circuitBreaker,
        mockCarrierScenario,
        mockExpressWebhookSecret: shiphubWebhookSecret,
        swiftPostWebhookSecret: shiphubWebhookSecret,
        allowedOrigins: parseAllowedOrigins(process.env.CORS_ORIGINS || process.env.WEB_ORIGIN),
        sources,
    };
}

export const config = loadConfig();
