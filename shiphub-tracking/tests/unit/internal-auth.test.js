// /internal/v1 requires x-internal-key (iteration-7 review, must-fix 4).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/test-env.js';

const { requireInternalKey } = await import('../../src/middleware/internal-auth.js');
const { env } = await import('../../src/config/env.js');

function run(headers) {
    const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
    let passed = false;
    requireInternalKey({ headers }, res, () => { passed = true; });
    return { passed, status: res.statusCode };
}

test('rejects a request with no key', () => {
    assert.deepEqual(run({}), { passed: false, status: 401 });
});

test('rejects a wrong key', () => {
    assert.deepEqual(run({ 'x-internal-key': 'wrong' }), { passed: false, status: 401 });
});

test('accepts the configured key', () => {
    assert.deepEqual(run({ 'x-internal-key': env.apiInternalKey }), { passed: true, status: 200 });
});

test('rejects everything when no key is configured', () => {
    const saved = env.apiInternalKey;
    env.apiInternalKey = '';
    try {
        assert.deepEqual(run({ 'x-internal-key': '' }), { passed: false, status: 401 });
    } finally {
        env.apiInternalKey = saved;
    }
});
