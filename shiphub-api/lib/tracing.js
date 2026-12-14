import { ROOT_CONTEXT, SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';

/**
 * Small tracing helpers shared by the logger and the queue workers.
 * Documented in docs/architecture/tracing.md. shiphub-tracking has the same
 * file at src/lib/tracing.js (keep the two in step).
 *
 * Every helper is safe when tracing is off: the OpenTelemetry API then
 * returns no-op spans and an all-zero trace ID, which is treated as "none".
 */

const tracer = trace.getTracer('shiphub');

const INVALID_TRACE_ID = '00000000000000000000000000000000';

/** { traceId, spanId } of the active span, or null when there is none. */
export function getTraceIds() {
    const spanContext = trace.getActiveSpan()?.spanContext();
    if (!spanContext || spanContext.traceId === INVALID_TRACE_ID) return null;
    return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}

/**
 * Run fn without creating spans. Used for SQS long polls and queue-depth
 * reads, which run all the time and would each start an empty trace.
 */
export function withoutTracing(fn) {
    return context.with(suppressTracing(context.active()), fn);
}

// Span attributes cannot be null or undefined, so drop those.
const definedOnly = (object) =>
    Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null));

// SQS message attributes look like { traceparent: { DataType, StringValue } }.
const sqsAttributeGetter = {
    keys: (carrier) => Object.keys(carrier ?? {}),
    get: (carrier, key) => carrier?.[key]?.StringValue,
};

/**
 * Run fn inside a "process" span for one SQS message. The span's parent is the
 * span that sent the message (the AWS SDK instrumentation puts `traceparent`
 * in the message attributes), so the consumer joins the producer's trace.
 */
export function runInMessageSpan(message, { queueUrl, attributes = {} }, fn) {
    const queue = String(queueUrl ?? '').split('/').pop() || 'sqs';
    const parent = propagation.extract(ROOT_CONTEXT, message?.MessageAttributes, sqsAttributeGetter);

    return tracer.startActiveSpan(
        `${queue} process`,
        {
            kind: SpanKind.CONSUMER,
            attributes: definedOnly({
                'messaging.system': 'aws_sqs',
                'messaging.operation.type': 'process',
                'messaging.destination.name': queue,
                'url.full': queueUrl,
                'messaging.message.id': message?.MessageId,
                ...attributes,
            }),
        },
        parent,
        async (span) => {
            try {
                return await fn(span);
            } catch (error) {
                span.recordException(error);
                span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
                throw error;
            } finally {
                span.end();
            }
        }
    );
}

/** Mark the active span as failed without throwing (for caught errors). */
export function markActiveSpanFailed(error) {
    const span = trace.getActiveSpan();
    if (!span) return;
    span.recordException(error);
    span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
}

/**
 * Run a cache lookup inside its own span, "cache get <cache>", so a trace
 * shows whether the request was served from Redis. fn returns the cached
 * value or null; the span gets cache.hit = true/false. Attributes must not
 * contain IDs that are only useful in logs (the key is fine: no personal data).
 */
export function runInCacheSpan(cache, attributes, fn) {
    return tracer.startActiveSpan(
        `cache get ${cache}`,
        { kind: SpanKind.CLIENT, attributes: definedOnly({ 'cache.name': cache, 'db.system': 'redis', ...attributes }) },
        async (span) => {
            try {
                const value = await fn(span);
                span.setAttribute('cache.hit', value !== null && value !== undefined);
                return value;
            } finally {
                span.end();
            }
        },
    );
}

/** Run fn inside an internal child span (e.g. the projection step). */
export function runInSpan(name, attributes, fn) {
    return tracer.startActiveSpan(
        name,
        { kind: SpanKind.INTERNAL, attributes: definedOnly(attributes ?? {}) },
        async (span) => {
            try {
                return await fn(span);
            } catch (error) {
                span.recordException(error);
                span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
                throw error;
            } finally {
                span.end();
            }
        },
    );
}
