// Day 40: production must refuse a bad deployment at start-up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dummy = 'test-dummy-value-not-a-real-secret-0000';

// Production needs TLS to PostgreSQL (postgres-tls.test.js); a stand-in CA file.
const caFile = join(mkdtempSync(join(tmpdir(), 'rds-ca-')), 'rds-global-bundle.pem');
writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n');

// config/env.js validates process.env when it is imported: give it dummy values first.
Object.assign(process.env, {
    NODE_ENV: 'test',
    MOCK_EXPRESS_API_KEY: dummy,
    SWIFT_POST_API_KEY: dummy,
    PG_ROOT_PASS: dummy,
    WEBHOOK_ENABLED: 'false',
});
const { loadConfig, ConfigValidationError } = await import('../src/config/env.js');

function prodSource(overrides = {}) {
    const source = {
        NODE_ENV: 'production',
        PGHOST: 'shiphub.abc123.ap-southeast-2.rds.amazonaws.com',
        PG_ROOT_PASS: dummy,
        MOCK_EXPRESS_API_KEY: dummy,
        SWIFT_POST_API_KEY: dummy,
        API_URL: 'http://shiphub-carrier:4000',
        WEBHOOK_ENABLED: 'true',
        SHIPHUB_WEBHOOK_URL: 'http://api:3000/webhooks/carriers',
        MOCK_EXPRESS_WEBHOOK_SECRET: dummy,
        SWIFT_POST_WEBHOOK_SECRET: dummy,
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
    assert.equal(config.port, 4000);
});

test('production without a database address stops with a clear message', () => {
    assert.ok(errorsFor(prodSource({ PGHOST: undefined }))
        .includes('PGHOST: required in production; the local default is not used'));
});

test('production refuses localhost for the database, API_URL and the webhook', () => {
    assert.ok(errorsFor(prodSource({ PGHOST: 'localhost' })).some((e) => e.startsWith('PGHOST: points at localhost')));
    assert.ok(errorsFor(prodSource({ API_URL: undefined }))
        .includes('API_URL: required in production; the local default is not used'));
    assert.ok(errorsFor(prodSource({ SHIPHUB_WEBHOOK_URL: 'http://localhost:3000/webhooks/carriers' }))
        .some((e) => e.startsWith('SHIPHUB_WEBHOOK_URL: points at localhost')));
});

test('development still starts on the compose defaults', () => {
    const config = loadConfig({ source: prodSource({ NODE_ENV: 'development', PGHOST: undefined, API_URL: undefined }) });
    assert.equal(config.postgres.host, 'postgres');
});
