import { SpanStatusCode, context, trace } from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";

/**
 * Small tracing helpers. Every one is safe when tracing is off: the
 * OpenTelemetry API then returns no-op spans and an all-zero trace ID.
 * Same span attribute as shiphub-api and shiphub-tracking, so X-Ray can index
 * it as the annotation `shiphub_correlation_id` (copied by deploy/otel/collector.yaml).
 */

export const CORRELATION_ATTRIBUTE = "shiphub.correlation_id";

const tracer = trace.getTracer("shiphub-carrier");

const INVALID_TRACE_ID = "00000000000000000000000000000000";

/** { traceId, spanId } of the active span, or null when there is none. */
export function getTraceIds() {
    const spanContext = trace.getActiveSpan()?.spanContext();
    if (!spanContext || spanContext.traceId === INVALID_TRACE_ID) return null;
    return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}

/** Put the correlation ID on the active span (no-op without one). */
export function setSpanCorrelationId(correlationId) {
    if (correlationId) {
        trace.getActiveSpan()?.setAttribute(CORRELATION_ATTRIBUTE, correlationId);
    }
}

/**
 * Run fn without creating spans. The workers poll PostgreSQL every few
 * seconds; without this every empty poll would start its own trace.
 */
export function withoutTracing(fn) {
    return context.with(suppressTracing(context.active()), fn);
}

/**
 * Run fn inside a new active span; its status follows the result.
 * Used by the workers once a poll has found real work.
 */
export function runInSpan(name, attributes, fn) {
    const clean = Object.fromEntries(
        Object.entries(attributes ?? {}).filter(([, value]) => value !== undefined && value !== null)
    );

    return tracer.startActiveSpan(name, { attributes: clean }, async (span) => {
        try {
            return await fn(span);
        } catch (error) {
            span.recordException(error);
            span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
            throw error;
        } finally {
            span.end();
        }
    });
}

/**
 * Record a finished span after the fact, from startTime to now. Used where the
 * work runs before we know it was worth tracing (a worker poll that turned out
 * to have a job), so idle polls never create spans.
 */
export function recordSpan(name, attributes, startTime, error) {
    const clean = Object.fromEntries(
        Object.entries(attributes ?? {}).filter(([, value]) => value !== undefined && value !== null)
    );
    const span = tracer.startSpan(name, { attributes: clean, startTime });
    if (error) {
        span.recordException(error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
    }
    span.end();
}
