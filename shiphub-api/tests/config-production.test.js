// Day 40: production must refuse a bad deployment at start-up.
// A missing database address, a localhost address or static AWS keys stop the
// service with a clear message instead of failing later with a DNS error.
import './helpers/test-env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, ConfigValidationError } from '../src/core/config/config.js';

const dummy = 'test-dummy-value-not-a-real-secret-0000';

// Production needs TLS to PostgreSQL (postgres-tls.test.js); a stand-in CA file.
const caFile = join(mkdtempSync(join(tmpdir(), 'rds-ca-')), 'rds-global-bundle.pem');
writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n');

// What the ECS task definition gives the API (values here are fake).
function prodSource(overrides = {}) {
    const source = {
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://shiphub.example.com',
        PGHOST: 'shiphub.abc123.ap-southeast-2.rds.amazonaws.com',
        PGDATABASE: 'shiphub',
        PG_ROOT_USER: 'shiphub',
        PG_ROOT_PASS: dummy,
        MONGODB_URI: `mongodb+srv://shiphub:${dummy}@cluster0.example.mongodb.net/shiphub`,
        JWT_SECRET: dummy,
        MOCK_EXPRESS_API_KEY: dummy,
        SWIFT_POST_API_KEY: dummy,
        MOCK_EXPRESS_WEBHOOK_SECRET: dummy,
        SWIFT_POST_WEBHOOK_SECRET: dummy,
        MOCK_EXPRESS_URL: 'http://shiphub-carrier:4000/mock-express',
        SWIFT_POST_URL: 'http://shiphub-carrier:4000/swift-post',
        AWS_REGION: 'ap-southeast-2',
        SHIPMENT_WEBHOOK_QUEUE_URL: 'https://sqs.ap-southeast-2.amazonaws.com/123456789012/shiphub-webhook',
        S3_SHIPMENT_LABELS_BUCKET: 'shiphub-labels-example',
        INTERNAL_API_KEY: dummy,
        AUTH_PRIVATE_KEY: dummy,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: caFile,
        ...overrides,
    };
    for (const [key, value] of Object.entries(source)) {
        if (value === undefined) delete source[key];
    }
    return source;
}

function errorsFor(source) {
    try {
        loadConfig({ source });
    } catch (error) {
        assert.ok(error instanceof ConfigValidationError, error.message);
        return error.errors;
    }
    return [];
}

test('a complete production configuration loads', () => {
    const config = loadConfig({ source: prodSource() });
    assert.equal(config.isProd, true);
    assert.equal(config.postgres.host, 'shiphub.abc123.ap-southeast-2.rds.amazonaws.com');
    assert.equal(config.webOrigin, 'https://shiphub.example.com');
    assert.equal(config.aws.awsAccessKey, '');
});

test('production without a database address stops with a clear message', () => {
    const errors = errorsFor(prodSource({ PGHOST: undefined }));
    assert.ok(errors.includes('PGHOST: required in production; the local default is not used'), errors.join('\n'));
});

test('production with a localhost database stops', () => {
    assert.ok(errorsFor(prodSource({ PGHOST: 'localhost' })).some((e) => e.startsWith('PGHOST: points at localhost')));
    const uri = `postgresql://shiphub:${dummy}@127.0.0.1:5432/shiphub`;
    assert.ok(errorsFor(prodSource({ POSTGRES_URI: uri })).some((e) => e.startsWith('POSTGRES_URI: points at 127.0.0.1')));
});

test('production without a MongoDB address stops', () => {
    const errors = errorsFor(prodSource({ MONGODB_URI: undefined, MONGO_ROOT_PASS: dummy }));
    assert.ok(errors.includes('MONGO_HOST: required in production; the local default is not used'), errors.join('\n'));
    const local = errorsFor(prodSource({ MONGODB_URI: `mongodb://admin:${dummy}@localhost:27017/shiphub` }));
    assert.ok(local.some((e) => e.startsWith('MONGODB_URI: points at localhost')));
});

test('production without WEB_ORIGIN stops instead of using localhost:5173', () => {
    const errors = errorsFor(prodSource({ WEB_ORIGIN: undefined }));
    assert.ok(errors.includes('WEB_ORIGIN: required in production; the local default is not used'), errors.join('\n'));
});

test('production refuses a localhost carrier or Redis address', () => {
    assert.ok(errorsFor(prodSource({ MOCK_EXPRESS_URL: 'http://localhost:4000/mock-express' }))
        .some((e) => e.startsWith('MOCK_EXPRESS_URL: points at localhost')));
    assert.ok(errorsFor(prodSource({ REDIS_URL: 'redis://127.0.0.1:6379' }))
        .some((e) => e.startsWith('REDIS_URL: points at 127.0.0.1')));
});

test('production refuses static AWS access keys (the task role is used)', () => {
    const errors = errorsFor(prodSource({ AWS_ACCESS_KEY_ID: dummy, AWS_SECRET_ACCESS_KEY: dummy }));
    assert.ok(errors.some((e) => e.includes('must not be set in production')), errors.join('\n'));
});

test('development still starts on the compose defaults', () => {
    const config = loadConfig({
        source: prodSource({ NODE_ENV: 'development', PGHOST: undefined, WEB_ORIGIN: undefined }),
    });
    assert.equal(config.postgres.host, 'postgres');
    assert.equal(config.webOrigin, 'http://localhost:5173');
});
