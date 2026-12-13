import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { context, propagation, trace } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import '../helpers/test-env.js';

const { getTraceIds, markActiveSpanFailed, runInMessageSpan, withoutTracing } = await import('../../src/lib/tracing.js');
const { createLogger } = await import('../../src/lib/logger.js');

// The same pieces NodeSDK sets up in instrumentation.js, with spans kept in memory.
const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
const contextManager = new AsyncLocalStorageContextManager().enable();
context.setGlobalContextManager(contextManager);
propagation.setGlobalPropagator(new W3CTraceContextPropagator());
trace.setGlobalTracerProvider(provider);

after(async () => {
    await provider.shutdown();
    contextManager.disable();
    trace.disable();
    propagation.disable();
    context.disable();
});

const tracer = trace.getTracer('test');

/** Spans finished so far (the processor exports asynchronously). */
async function finishedSpans() {
    await provider.forceFlush();
    return exporter.getFinishedSpans();
}
const QUEUE_URL = 'https://sqs.ap-southeast-2.amazonaws.com/123456789012/shiphub-tracking';

/** What the AWS SDK instrumentation adds to an SQS message it sends. */
function messageSentFrom(span) {
    const headers = {};
    propagation.inject(trace.setSpan(context.active(), span), headers);
    return {
        MessageId: 'msg-1',
        MessageAttributes: Object.fromEntries(
            Object.entries(headers).map(([key, value]) => [key, { DataType: 'String', StringValue: value }])
        ),
    };
}

test('getTraceIds returns null when no span is active', () => {
    assert.equal(getTraceIds(), null);
});

test('runInMessageSpan joins the trace of the span that sent the message', async () => {
    exporter.reset();
    const producer = tracer.startSpan('shiphub-tracking send');
    const message = messageSentFrom(producer);
    producer.end();

    const ids = await runInMessageSpan(
        message,
        { queueUrl: QUEUE_URL, attributes: { 'shiphub.shipment_id': 'shp_1', 'shiphub.event_id': undefined } },
        async () => getTraceIds()
    );

    const span = (await finishedSpans()).find((s) => s.name === 'shiphub-tracking process');
    assert.ok(span, 'process span was recorded');
    assert.equal(span.spanContext().traceId, producer.spanContext().traceId);
    assert.equal(span.parentSpanContext?.spanId, producer.spanContext().spanId);
    assert.equal(span.attributes['messaging.message.id'], 'msg-1');
    assert.equal(span.attributes['shiphub.shipment_id'], 'shp_1');
    assert.ok(!('shiphub.event_id' in span.attributes), 'undefined attributes are dropped');
    assert.deepEqual(ids, { traceId: span.spanContext().traceId, spanId: span.spanContext().spanId });
});

test('runInMessageSpan starts a new trace when the message has no trace context', async () => {
    exporter.reset();
    await runInMessageSpan({ MessageId: 'msg-2' }, { queueUrl: QUEUE_URL }, async () => {});

    const [span] = await finishedSpans();
    assert.equal(span.parentSpanContext, undefined);
});

test('runInMessageSpan records a thrown error and rethrows it', async () => {
    exporter.reset();
    await assert.rejects(
        runInMessageSpan({ MessageId: 'msg-3' }, { queueUrl: QUEUE_URL }, async () => {
            throw new Error('db down');
        }),
        /db down/
    );

    const [span] = await finishedSpans();
    assert.equal(span.status.code, 2); // SpanStatusCode.ERROR
    assert.equal(span.events[0].name, 'exception');
});

test('markActiveSpanFailed marks the span for an error that was caught', async () => {
    exporter.reset();
    await runInMessageSpan({ MessageId: 'msg-4' }, { queueUrl: QUEUE_URL }, async () => {
        markActiveSpanFailed(new Error('carrier timeout'));
    });

    const [span] = await finishedSpans();
    assert.equal(span.status.code, 2);
    assert.equal(span.status.message, 'carrier timeout');
});

test('withoutTracing suppresses spans started inside it', async () => {
    exporter.reset();
    await withoutTracing(async () => tracer.startSpan('SQS.ReceiveMessage').end());
    assert.equal((await finishedSpans()).length, 0);
});

test('log lines carry traceId and spanId of the active span', () => {
    const lines = [];
    const logger = createLogger({ level: 'info', write: (line) => lines.push(JSON.parse(line)) });

    tracer.startActiveSpan('POST /webhooks/carriers', (span) => {
        logger.info('inside');
        span.end();
    });
    logger.info('outside');

    assert.equal(lines[0].traceId.length, 32);
    assert.equal(lines[0].spanId.length, 16);
    assert.equal(lines[1].traceId, undefined);
});
