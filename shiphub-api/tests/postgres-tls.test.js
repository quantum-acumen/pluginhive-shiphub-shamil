// Day 41: the connection to PostgreSQL (RDS) must be encrypted and the server
// certificate verified. Production refuses to start without it; the laptop
// (docker compose) keeps the plain connection.
import './helpers/test-env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigValidationError } from '../src/core/config/config.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import pg from 'pg';

const dummy = 'test-dummy-value-not-a-real-secret-0000';
const REFUSE = 'PGSSLMODE: production refuses an unencrypted PostgreSQL connection; set PGSSLMODE=verify-full and PGSSLROOTCERT to the AWS RDS CA bundle';

// Stand-in for the AWS RDS bundle: only its PEM shape is checked here.
const dir = mkdtempSync(join(tmpdir(), 'rds-ca-'));
const caFile = join(dir, 'rds-global-bundle.pem');
writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n');
const notPem = join(dir, 'not-a-cert.txt');
writeFileSync(notPem, 'hello');

const tls = { PGSSLMODE: 'verify-full', PGSSLROOTCERT: caFile };

// What the ECS task definition gives this service (values are fake).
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

test('production with verify-full and the RDS bundle loads a verifying TLS config', () => {
    const { postgres } = loadConfig({ source: prodSource(tls) });
    assert.equal(postgres.sslMode, 'verify-full');
    assert.equal(postgres.ssl.rejectUnauthorized, true);
    assert.match(postgres.ssl.ca, /BEGIN CERTIFICATE/);
});

test('production without PGSSLMODE refuses to start with a clear message', () => {
    const errors = errorsFor(prodSource({ PGSSLMODE: undefined, PGSSLROOTCERT: undefined }));
    assert.ok(errors.includes(REFUSE), errors.join('\n'));
});

test('production with PGSSLMODE=disable refuses to start', () => {
    assert.ok(errorsFor(prodSource({ ...tls, PGSSLMODE: 'disable' })).includes(REFUSE));
});

test('modes that skip certificate checks are not accepted', () => {
    for (const mode of ['require', 'no-verify', 'prefer']) {
        const errors = errorsFor(prodSource({ ...tls, PGSSLMODE: mode }));
        assert.ok(errors.includes('PGSSLMODE: must be one of disable, verify-full'), `${mode}: ${errors.join('\n')}`);
    }
});

test('verify-full needs a readable PEM CA bundle', () => {
    assert.ok(errorsFor(prodSource({ ...tls, PGSSLROOTCERT: undefined }))
        .includes('PGSSLROOTCERT: required when PGSSLMODE=verify-full (path to the AWS RDS CA bundle)'));
    assert.ok(errorsFor(prodSource({ ...tls, PGSSLROOTCERT: join(dir, 'missing.pem') }))
        .some((e) => e.startsWith('PGSSLROOTCERT: could not read the CA bundle')));
    assert.ok(errorsFor(prodSource({ ...tls, PGSSLROOTCERT: notPem }))
        .some((e) => e.endsWith('is not a PEM certificate bundle')));
});

test('the laptop (compose) keeps a plain connection by default', () => {
    const { postgres } = loadConfig({ source: prodSource({ NODE_ENV: 'development', PGSSLMODE: undefined, PGSSLROOTCERT: undefined }) });
    assert.equal(postgres.sslMode, 'disable');
    assert.equal(postgres.ssl, false);
});

// A fake server that answers the TLS request with "N" (no TLS), like a
// PostgreSQL without SSL or something in the middle stripping it.
async function connectToServerWithoutTls(ssl) {
    let firstMessage;
    const server = net.createServer((socket) => {
        socket.once('data', (chunk) => {
            firstMessage = chunk;
            socket.end('N');
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const client = new pg.Client({
        host: '127.0.0.1',
        port: server.address().port,
        user: 'shiphub',
        password: dummy,
        database: 'shiphub',
        connectionTimeoutMillis: 2000,
        ssl,
    });
    try {
        await client.connect();
        return { error: null, firstMessage };
    } catch (error) {
        return { error, firstMessage };
    } finally {
        await client.end().catch(() => {});
        server.close();
    }
}

test('with the production TLS config the client asks for TLS first and stops if the server refuses it', async () => {
    const { postgres } = loadConfig({ source: prodSource(tls) });
    const { error, firstMessage } = await connectToServerWithoutTls(postgres.ssl);
    // SSLRequest: length 8, code 80877103. Sent before the user name or password.
    assert.equal(firstMessage.readInt32BE(4), 80877103);
    assert.match(error?.message ?? '', /does not support SSL/);
});
