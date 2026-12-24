import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import './helpers/test-env.js';

const {
    registry,
    initMetrics,
    captureRoute,
    recordHttpRequest,
    carrierLabel,
    statusClass,
    registerQueueDepth,
    startMetricsServer,
    recordWebhookProcessing,
} = await import('../src/core/observability/metrics.js');

initMetrics('test-service');

async function value(name, labels) {
    const metric = registry.getSingleMetric(name);
    const { values } = await metric.get();
    const match = values.find((v) =>
        Object.entries(labels).every(([key, val]) => v.labels[key] === val));
    return match?.value;
}

// Runs an app with the same middleware order as app.js and returns the
// route label recorded for each request.
async function routesFor(app, paths) {
    const seen = [];
    const outer = express();
    outer.use((req, res, next) => {
        res.on('finish', () => seen.push(req.metricsRoute ?? 'unmatched'));
        next();
    });
    outer.use(captureRoute);
    outer.use(app);

    const server = outer.listen(0);
    try {
        const { port } = server.address();
        for (const path of paths) await fetch(`http://127.0.0.1:${port}${path}`);
        await new Promise((r) => setTimeout(r, 20));
    } finally {
        server.close();
    }
    return seen;
}

test('route label is the pattern, not the URL, through nested routers', async () => {
    const router = express.Router();
    router.get('/:carrier', (req, res) => res.json({ ok: true }));

    const sub = express();
    sub.use('/webhooks', router);

    const app = express();
    app.get('/health', (req, res) => res.json({ ok: true }));
    app.use('/', sub);

    const routes = await routesFor(app, ['/health', '/webhooks/MOCK_EXPRESS', '/webhooks/abc123', '/no/such/path?x=1']);
    assert.deepEqual(routes, ['/health', '/webhooks/:carrier', '/webhooks/:carrier', 'unmatched']);
});

test('http requests are counted by method, route and status class', async () => {
    const req = { method: 'POST', metricsRoute: '/graphql' };
    const before = (await value('shiphub_http_requests_total', { route: '/graphql', status_class: '5xx' })) ?? 0;

    recordHttpRequest(req, 503, 0.02);
    recordHttpRequest({ method: 'BREW', metricsRoute: '/graphql' }, 200, 0.01);

    assert.equal(await value('shiphub_http_requests_total', { route: '/graphql', status_class: '5xx' }), before + 1);
    assert.equal(await value('shiphub_http_requests_total', { method: 'OTHER', status_class: '2xx' }), 1);
});

test('label helpers only return values from a fixed set', () => {
    assert.equal(carrierLabel('mock_express'), 'MOCK_EXPRESS');
    assert.equal(carrierLabel('shipment-123'), 'unknown');
    assert.equal(carrierLabel(undefined), 'unknown');
    assert.equal(statusClass(404), '4xx');
    assert.equal(statusClass(999), 'unknown');
});

test('webhook histogram records carrier and outcome, unknown carriers collapse', async () => {
    recordWebhookProcessing('SWIFT_POST', 'success', 0.12);
    recordWebhookProcessing('attacker-value-1', 'failure', 0.01);

    const { values } = await registry.getSingleMetric('shiphub_webhook_processing_duration_seconds').get();
    const count = (carrier, outcome) => values.find((v) =>
        v.metricName.endsWith('_count') && v.labels.carrier === carrier && v.labels.outcome === outcome)?.value;

    assert.equal(count('SWIFT_POST', 'success'), 1);
    assert.equal(count('unknown', 'failure'), 1);
    assert.doesNotMatch(await registry.metrics(), /attacker-value-1/);
});

test('queue depth reads SQS on scrape and drops the series when SQS fails', async () => {
    let fail = false;
    const errors = [];
    registerQueueDepth({
        queue: 'test-queue',
        readAttributes: async () => {
            if (fail) throw new Error('AccessDenied');
            return {
                ApproximateNumberOfMessages: '7',
                ApproximateNumberOfMessagesNotVisible: '2',
                ApproximateNumberOfMessagesDelayed: '0',
            };
        },
        onError: (error) => errors.push(error.message),
    });

    assert.match(await registry.metrics(), /shiphub_sqs_queue_depth\{queue="test-queue",state="visible",service="test-service"\} 7/);

    fail = true;
    const text = await registry.metrics();
    assert.doesNotMatch(text, /queue="test-queue"/);
    assert.deepEqual(errors, ['AccessDenied']);

    registry.removeSingleMetric('shiphub_sqs_queue_depth');
});

test('worker metrics server serves Prometheus text on /metrics only', async () => {
    const server = await startMetricsServer(0);
    try {
        const ok = await fetch(`http://127.0.0.1:${server.port}/metrics`);
        assert.equal(ok.status, 200);
        assert.match(ok.headers.get('content-type'), /text\/plain/);
        assert.match(await ok.text(), /# TYPE shiphub_http_requests_total counter/);

        const other = await fetch(`http://127.0.0.1:${server.port}/`);
        assert.equal(other.status, 404);
    } finally {
        await server.close();
    }
});

test('order failures split into rejected (4xx) and failed (everything else)', async () => {
    const { orderFailureOutcome } = await import('../src/core/observability/metrics.js');
    const { validationError } = await import('../src/core/errors/app.errors.js');
    const { HttpError } = await import('../src/core/errors/http-error.js');

    assert.equal(orderFailureOutcome(validationError('customer is required')), 'rejected');
    assert.equal(orderFailureOutcome(new HttpError(409, 'in progress')), 'rejected');
    assert.equal(orderFailureOutcome(new Error('connection reset')), 'failed');
    assert.equal(orderFailureOutcome(new HttpError(503, 'down')), 'failed');
});

test('search index writes record latency from the Postgres write, and failures without latency', async () => {
    const { recordSearchIndexWrite } = await import('../src/core/observability/metrics.js');
    const writtenAt = new Date(Date.now() - 200).toISOString();

    recordSearchIndexWrite('orders', 'create', 'success', writtenAt);
    recordSearchIndexWrite('orders', 'update', 'failure');
    recordSearchIndexWrite('bogus', 'bogus', 'success', writtenAt);

    assert.equal(await value('shiphub_search_index_writes_total', { index: 'orders', operation: 'create', outcome: 'success' }), 1);
    assert.equal(await value('shiphub_search_index_writes_total', { index: 'orders', operation: 'update', outcome: 'failure' }), 1);
    assert.equal(await value('shiphub_search_index_writes_total', { index: 'unknown', operation: 'unknown', outcome: 'success' }), 1);

    const { values } = await registry.getSingleMetric('shiphub_search_index_latency_seconds').get();
    const sum = values.find((v) => v.metricName.endsWith('_sum') && v.labels.index === 'orders' && v.labels.operation === 'create');
    assert.ok(sum.value >= 0.2 && sum.value < 5, `lag ${sum.value}s`);
    const updateCount = values.find((v) => v.metricName.endsWith('_count') && v.labels.index === 'orders' && v.labels.operation === 'update');
    assert.equal(updateCount?.value ?? 0, 0);
});

test('label purchases count carrier and outcome only, from fixed sets', async () => {
    const { recordLabelPurchase } = await import('../src/core/observability/metrics.js');
    recordLabelPurchase('MOCK_EXPRESS', 'purchased');
    recordLabelPurchase('mock_express', 'replayed');
    recordLabelPurchase(null, 'rejected');
    recordLabelPurchase('SHIP-1234-made-up', 'something-new');

    assert.equal(await value('shiphub_labels_purchased_total', { carrier: 'MOCK_EXPRESS', outcome: 'purchased' }), 1);
    assert.equal(await value('shiphub_labels_purchased_total', { carrier: 'MOCK_EXPRESS', outcome: 'replayed' }), 1);
    assert.equal(await value('shiphub_labels_purchased_total', { carrier: 'unknown', outcome: 'rejected' }), 1);
    assert.equal(await value('shiphub_labels_purchased_total', { carrier: 'unknown', outcome: 'failed' }), 1);
    assert.doesNotMatch(await registry.metrics(), /SHIP-1234|something-new/);
});

test('known business series start at 0, per process, never for unknown carriers', async () => {
    const { primeBusinessSeries } = await import('../src/core/observability/metrics.js');
    primeBusinessSeries('api');
    primeBusinessSeries('worker');
    const text = await registry.metrics();
    assert.match(text, /shiphub_orders_created_total\{outcome="rejected",service="test-service"\} 0/);
    assert.match(text, /shiphub_labels_purchased_total\{carrier="SWIFT_POST",outcome="failed",service="test-service"\} 0/);
    assert.match(text, /shiphub_webhook_processing_duration_seconds_count\{[^}]*carrier="MOCK_EXPRESS",outcome="duplicate"[^}]*\} 0/);
    assert.doesNotMatch(text, /shiphub_labels_purchased_total\{carrier="unknown",outcome="purchased"/);
});
