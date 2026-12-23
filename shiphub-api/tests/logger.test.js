import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/test-env.js';

const { createLogger, REDACTED } = await import('../src/core/observability/logger.js');
const { runWithCorrelation } = await import('../src/core/observability/correlation-context.js');

function capture(options = {}) {
    const lines = [];
    const logger = createLogger({
        service: 'test-service',
        level: 'debug',
        now: () => new Date('2026-01-01T00:00:00.000Z'),
        write: (line) => lines.push(JSON.parse(line)),
        ...options,
    });
    return { logger, lines };
}

test('writes one JSON object with the core fields', () => {
    const { logger, lines } = capture();
    logger.info('Shipment booked', { event: 'shipment.booked', shipmentId: 'shp_1', durationMs: 12 });

    assert.deepEqual(lines, [{
        timestamp: '2026-01-01T00:00:00.000Z',
        level: 'info',
        service: 'test-service',
        message: 'Shipment booked',
        event: 'shipment.booked',
        shipmentId: 'shp_1',
        durationMs: 12,
    }]);
});

test('adds the correlation id in scope', async () => {
    const { logger, lines } = capture();
    await runWithCorrelation('corr-12345678', async () => logger.info('inside'));
    logger.info('outside');

    assert.equal(lines[0].correlationId, 'corr-12345678');
    assert.equal('correlationId' in lines[1], false);
});

test('redacts secrets by key name at any depth and inside text', () => {
    const { logger, lines } = capture();
    logger.warn('Bearer abc.def.ghi rejected', {
        password: 'hunter2',
        headers: { authorization: 'Bearer abc', 'x-api-key': 'k' },
        nested: { refreshToken: 't', ok: 'visible' },
    });

    const [line] = lines;
    assert.equal(line.message, 'Bearer [REDACTED] rejected');
    assert.equal(line.password, REDACTED);
    assert.equal(line.headers.authorization, REDACTED);
    assert.equal(line.headers['x-api-key'], REDACTED);
    assert.equal(line.nested.refreshToken, REDACTED);
    assert.equal(line.nested.ok, 'visible');
    assert.doesNotMatch(JSON.stringify(line), /hunter2/);
});

test('serialises errors with name, message and code', () => {
    const { logger, lines } = capture();
    const error = Object.assign(new Error('boom'), { code: 'E_TEST' });
    logger.error('Failed', { event: 'x.failed', error });

    assert.equal(lines[0].error.name, 'Error');
    assert.equal(lines[0].error.message, 'boom');
    assert.equal(lines[0].error.code, 'E_TEST');
    assert.ok(lines[0].error.stack);
});

test('callers cannot overwrite core fields', () => {
    const { logger, lines } = capture();
    logger.info('real', { level: 'error', service: 'fake', timestamp: 'x' });

    assert.equal(lines[0].level, 'info');
    assert.equal(lines[0].service, 'test-service');
    assert.equal(lines[0].timestamp, '2026-01-01T00:00:00.000Z');
});

test('drops lines below the configured level', () => {
    const { logger, lines } = capture({ level: 'warn' });
    logger.debug('no');
    logger.info('no');
    logger.warn('yes');

    assert.deepEqual(lines.map((l) => l.message), ['yes']);
});
