// Liveness and readiness (iteration-8 review, must-fix 1). Same lib as shiphub-api.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHealth } from '../../src/lib/health.js';

const up = async () => {};
const down = async () => { throw new Error('connection refused'); };

test('ready when every required dependency is up', async () => {
    const health = createHealth({ service: 's', checks: [{ name: 'postgres', run: up }, { name: 'sqs', run: up }] });
    const { httpStatus, body } = await health.readiness();
    assert.equal(httpStatus, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.checks.postgres.status, 'up');
});

test('503 when a required dependency is down', async () => {
    const health = createHealth({ service: 's', checks: [{ name: 'postgres', run: up }, { name: 'mongo', run: down }] });
    const { httpStatus, body } = await health.readiness();
    assert.equal(httpStatus, 503);
    assert.equal(body.status, 'unavailable');
    assert.deepEqual({ status: body.checks.mongo.status, error: body.checks.mongo.error }, { status: 'down', error: 'connection refused' });
});

test('an optional dependency down is degraded, not unavailable', async () => {
    const health = createHealth({ service: 's', checks: [{ name: 'postgres', run: up }, { name: 'redis', run: down, required: false }] });
    const { httpStatus, body } = await health.readiness();
    assert.equal(httpStatus, 200);
    assert.equal(body.status, 'degraded');
});

test('a hanging dependency counts as down after its timeout', async () => {
    const keepAlive = setTimeout(() => {}, 5000);
    const hang = () => new Promise(() => {});
    const health = createHealth({ service: 's', checks: [{ name: 'sqs', run: hang, timeoutMs: 50 }] });
    const { httpStatus, body } = await health.readiness();
    clearTimeout(keepAlive);
    assert.equal(httpStatus, 503);
    assert.match(body.checks.sqs.error, /timed out after 50ms/);
});

test('cacheMs reuses a result instead of calling the dependency again', async () => {
    let calls = 0;
    let clock = 0;
    const health = createHealth({ service: 's', now: () => clock, checks: [{ name: 'sqs', run: async () => { calls += 1; }, cacheMs: 15_000 }] });
    await health.readiness();
    clock = 10_000;
    await health.readiness();
    assert.equal(calls, 1);
    clock = 16_000;
    await health.readiness();
    assert.equal(calls, 2);
});

test('liveness never calls a dependency', async () => {
    let called = false;
    const health = createHealth({ service: 's', checks: [{ name: 'postgres', run: async () => { called = true; throw new Error('down'); } }] });
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    health.liveHandler({}, res);
    assert.equal(res.code, 200);
    assert.equal(called, false);
});
