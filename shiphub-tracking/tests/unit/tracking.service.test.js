import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/test-env.js';

const {
    CORRELATION_HEADER,
    resolveCorrelationId,
    runWithCorrelation,
    getCorrelationId,
} = await import('../../src/lib/correlation-context.js');

test('uses the incoming correlation id when it is valid', () => {
    assert.equal(resolveCorrelationId('abc-12345678'), 'abc-12345678');
});

test('creates a new id when none or an unsafe one is given', () => {
    const created = resolveCorrelationId(undefined);
    assert.match(created, /^[0-9a-f-]{36}$/);
    assert.notEqual(resolveCorrelationId('bad id\nwith newline'), 'bad id\nwith newline');
});

test('id is available inside the run and not outside', async () => {
    assert.equal(getCorrelationId(), null);
    await runWithCorrelation('corr-12345678', async () => {
        await new Promise((r) => setTimeout(r, 5));
        assert.equal(getCorrelationId(), 'corr-12345678');
    });
    assert.equal(getCorrelationId(), null);
});

test('header name matches the API service', () => {
    assert.equal(CORRELATION_HEADER, 'x-correlation-id');
});

test('request-id middleware reuses or creates the id and sets the response header', async () => {
    const { requestId } = await import('../../src/middleware/request-id.js');

    const run = (incoming) => new Promise((resolve) => {
        const headers = {};
        const req = { get: () => incoming };
        const res = { setHeader: (k, v) => { headers[k] = v; } };
        requestId(req, res, () => resolve({ headers, inside: getCorrelationId(), req }));
    });

    const reused = await run('client-id-12345');
    assert.equal(reused.headers[CORRELATION_HEADER], 'client-id-12345');
    assert.equal(reused.inside, 'client-id-12345');

    const created = await run(undefined);
    assert.ok(created.headers[CORRELATION_HEADER]);
    assert.equal(created.inside, created.headers[CORRELATION_HEADER]);
});
