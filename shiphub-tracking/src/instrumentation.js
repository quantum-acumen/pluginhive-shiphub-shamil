/**
 * OpenTelemetry tracing for shiphub-tracking and shiphub-tracking-worker.
 * Documented in docs/architecture/tracing.md. shiphub-api has the same
 * file at src/instrumentation.js (keep the two in step).
 *
 * Loaded before the app with `node --import ./src/instrumentation.js`, so the
 * libraries below are patched before anything imports them.
 *
 * Settings come from the standard OTEL_* variables:
 *   OTEL_SERVICE_NAME            span "service" in Jaeger (set per container)
 *   OTEL_EXPORTER_OTLP_ENDPOINT  where spans go, e.g. http://jaeger:4318
 *   OTEL_SDK_DISABLED=true       turn tracing off completely
 * With no endpoint set, tracing stays off, so tests and local runs without
 * Jaeger need nothing extra.
 */
import { register } from 'node:module';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { CORRELATION_ATTRIBUTE, CORRELATION_HEADER, resolveCorrelationId } from './lib/correlation-context.js';

// Requests that would only add noise: Prometheus scrapes and healthchecks.
const IGNORED_PATHS = new Set(['/metrics', '/health', '/health/live', '/health/ready']);

const enabled =
    process.env.OTEL_SDK_DISABLED !== 'true' &&
    Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);

if (enabled) {
    // ESM hook: lets OpenTelemetry patch modules loaded with `import`.
    register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

    // Same names the logger uses: shiphub-tracking, or shiphub-tracking-worker for worker.js.
    const isWorker = /worker\.js$/.test(process.argv[1] ?? '');
    process.env.OTEL_SERVICE_NAME ||=
        process.env.SERVICE_NAME || (isWorker ? 'shiphub-tracking-worker' : 'shiphub-tracking');

    const sdk = new NodeSDK({
        traceExporter: new OTLPTraceExporter(),
        instrumentations: [
            getNodeAutoInstrumentations({
                // Too chatty for this app: one span per file read or DNS lookup.
                '@opentelemetry/instrumentation-fs': { enabled: false },
                '@opentelemetry/instrumentation-dns': { enabled: false },
                '@opentelemetry/instrumentation-net': { enabled: false },
                '@opentelemetry/instrumentation-http': {
                    ignoreIncomingRequestHook: (req) =>
                        IGNORED_PATHS.has((req.url ?? '').split('?')[0]),
                    // Tag the HTTP server span (the X-Ray segment) with the
                    // correlation ID, and write the resolved ID back to the
                    // header so the correlation middleware uses the same one.
                    requestHook: (span, req) => {
                        if (!req?.headers) return;
                        const id = resolveCorrelationId(req.headers[CORRELATION_HEADER]);
                        req.headers[CORRELATION_HEADER] = id;
                        span.setAttribute(CORRELATION_ATTRIBUTE, id);
                    },
                },
            }),
        ],
    });

    sdk.start();

    // Send the last spans before the process exits.
    const shutdown = () => sdk.shutdown().catch(() => {});
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}
