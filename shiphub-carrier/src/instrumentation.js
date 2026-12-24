/**
 * OpenTelemetry tracing for shiphub-carrier and shiphub-carrier-worker.
 * Same file as shiphub-api and shiphub-tracking (src/instrumentation.js),
 * documented in docs/architecture/tracing.md; keep them in step.
 *
 * Loaded before the app with `node --import ./src/instrumentation.js`, so the
 * libraries below are patched before anything imports them.
 *
 * Settings come from the standard OTEL_* variables:
 *   OTEL_SERVICE_NAME            service name in Jaeger / X-Ray
 *   OTEL_EXPORTER_OTLP_ENDPOINT  where spans go: http://jaeger:4318 locally,
 *                                http://localhost:4318 (the collector sidecar) in AWS
 *   OTEL_SDK_DISABLED=true       turn tracing off completely
 * With no endpoint set, tracing stays off, so tests need nothing extra.
 *
 * A failing exporter only loses spans: the SDK exports in the background and
 * never blocks or fails a request.
 */
import { register } from "node:module";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { CORRELATION_HEADER, resolveCorrelationId } from "./shared/correlation-context.js";
import { CORRELATION_ATTRIBUTE } from "./shared/tracing.js";

// Requests that would only add noise: metric scrapes and health checks.
const IGNORED_PATHS = new Set(["/metrics", "/health"]);

const enabled =
    process.env.OTEL_SDK_DISABLED !== "true" &&
    Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);

if (enabled) {
    // ESM hook: lets OpenTelemetry patch modules loaded with `import`.
    register("@opentelemetry/instrumentation/hook.mjs", import.meta.url);

    // Same names the logger uses.
    const isWorker = /worker\.js$/.test(process.argv[1] ?? "");
    process.env.OTEL_SERVICE_NAME ||=
        process.env.SERVICE_NAME || (isWorker ? "shiphub-carrier-worker" : "shiphub-carrier");

    const sdk = new NodeSDK({
        traceExporter: new OTLPTraceExporter(),
        instrumentations: [
            getNodeAutoInstrumentations({
                "@opentelemetry/instrumentation-fs": { enabled: false },
                "@opentelemetry/instrumentation-dns": { enabled: false },
                "@opentelemetry/instrumentation-net": { enabled: false },
                "@opentelemetry/instrumentation-http": {
                    ignoreIncomingRequestHook: (req) =>
                        IGNORED_PATHS.has((req.url ?? "").split("?")[0]),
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
                // Queries only inside a request or a job span: the workers'
                // idle polls would otherwise each start an empty trace.
                "@opentelemetry/instrumentation-pg": { requireParentSpan: true },
            }),
        ],
    });

    sdk.start();

    // Send the last spans before the process exits.
    const shutdown = () => sdk.shutdown().catch(() => {});
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
}
