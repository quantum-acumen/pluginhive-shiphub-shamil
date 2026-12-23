// Day 40: production must refuse a bad deployment at start-up.
import '../helpers/test-env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, ConfigValidationError } from '../../src/config/env.js';

const dummy = 'test-dummy-value-not-a-real-secret-0000';

// Production needs TLS to PostgreSQL (postgres-tls.test.js); a stand-in CA file.
const caFile = join(mkdtempSync(join(tmpdir(), 'rds-ca-')), 'rds-global-bundle.pem');
writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n');

function prodSource(overrides = {}) {
    const source = {
        NODE_ENV: 'production',
        PGHOST: 'shiphub.abc123.ap-southeast-2.rds.amazonaws.com',
        TRACKING_DATABASE: 'shiphub_tracking',
        PG_ROOT_USER: 'shiphub',
        PG_ROOT_PASS: dummy,
        AWS_REGION: 'ap-southeast-2',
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

test('listens on 3001 by default: same as the Dockerfile, compose and the ECS containerPort', () => {
    assert.equal(loadConfig({ source: prodSource() }).port, 3001);
});

test('production without a database address stops with a clear message', () => {
    assert.ok(errorsFor(prodSource({ PGHOST: undefined }))
        .includes('PGHOST: required in production; the local default is not used'));
});

test('production with a localhost database stops', () => {
    assert.ok(errorsFor(prodSource({ PGHOST: '127.0.0.1' })).some((e) => e.startsWith('PGHOST: points at 127.0.0.1')));
});

test('production refuses static AWS access keys', () => {
    assert.ok(errorsFor(prodSource({ AWS_ACCESS_KEY_ID: dummy, AWS_SECRET_ACCESS_KEY: dummy }))
        .some((e) => e.includes('must not be set in production')));
});

test('development still starts on the compose defaults', () => {
    assert.equal(loadConfig({ source: prodSource({ NODE_ENV: 'development', PGHOST: undefined }) }).postgres.host, 'postgres');
});
