// Each carrier's webhooks must be verified with that carrier's own secret.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

// Two different secrets, set before config.js loads (test-env only fills gaps).
const MOCK_SECRET = 'mock-express-test-secret-0123456789';
const SWIFT_SECRET = 'swift-post-test-secret-9876543210ab';
process.env.MOCK_EXPRESS_WEBHOOK_SECRET = MOCK_SECRET;
process.env.SWIFT_POST_WEBHOOK_SECRET = SWIFT_SECRET;
await import('./helpers/test-env.js');
const { verifyCarrierSignature } = await import('../src/modules/carriers/verify-carrier-signature.middleware.js');

function call(body, secret) {
    const rawBody = Buffer.from(JSON.stringify(body));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
    const headers = { 'x-carrier-timestamp': timestamp, 'x-carrier-signature': `sha256=${signature}` };
    const req = { body, rawBody, get: (name) => headers[name.toLowerCase()] };
    const result = { status: 200, nextCalled: false };
    const res = {
        status(code) { result.status = code; return this; },
        json() { return this; },
    };
    verifyCarrierSignature(req, res, () => { result.nextCalled = true; });
    return result;
}

test('Swift Post webhook signed with the Swift Post secret is accepted', () => {
    assert.equal(call({ carrier_code: 'SWIFT_POST' }, SWIFT_SECRET).nextCalled, true);
});

test('Swift Post webhook signed with the Mock Express secret is rejected', () => {
    const result = call({ carrier_code: 'SWIFT_POST' }, MOCK_SECRET);
    assert.equal(result.nextCalled, false);
    assert.equal(result.status, 401);
});

test('Mock Express webhook needs the Mock Express secret', () => {
    assert.equal(call({ carrier: 'MOCK_EXPRESS' }, MOCK_SECRET).nextCalled, true);
    assert.equal(call({ carrier: 'MOCK_EXPRESS' }, SWIFT_SECRET).status, 401);
});
