// The carrier signs each carrier's webhooks with that carrier's own secret.
import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
    NODE_ENV: 'test',
    MOCK_EXPRESS_API_KEY: 'test-dummy-value-not-a-real-secret-0000',
    SWIFT_POST_API_KEY: 'test-dummy-value-not-a-real-secret-0000',
    PG_ROOT_PASS: 'test-dummy-value-not-a-real-secret-0000',
    WEBHOOK_ENABLED: 'false',
});
const { webhookSecretFor } = await import('../src/core/webhooks/webhooks.service.js');

const secrets = { MOCK_EXPRESS: 'mock-secret', SWIFT_POST: 'swift-secret' };

test('Mock Express payloads (carrier) use the Mock Express secret', () => {
    assert.equal(webhookSecretFor({ carrier: 'MOCK_EXPRESS' }, secrets), 'mock-secret');
});

test('Swift Post payloads (carrier_code) use the Swift Post secret', () => {
    assert.equal(webhookSecretFor({ carrier_code: 'SWIFT_POST' }, secrets), 'swift-secret');
});

test('an unknown carrier is never signed with some other secret', () => {
    assert.throws(() => webhookSecretFor({ carrier: 'OTHER' }, secrets), /No webhook secret/);
});
