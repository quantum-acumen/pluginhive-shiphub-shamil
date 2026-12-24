import http from 'node:http';
import client from 'prom-client';

/**
 * Prometheus metrics for shiphub-api and shiphub-worker.
 * Documented in docs/architecture/metrics.md. shiphub-tracking has the same
 * helpers (keep the two in step).
 *
 * Label rule: every label value must come from a small, fixed set. Never use
 * order, shipment, user or correlation IDs as labels; those belong in logs.
 */

export const registry = new client.Registry();

let defaultsStarted = false;

/** Call once at process start with the same name the logger uses. */
export function initMetrics(service) {
    registry.setDefaultLabels({ service });
    if (!defaultsStarted) {
        // process_* and nodejs_* metrics: CPU, memory, event loop lag, GC.
        client.collectDefaultMetrics({ register: registry });
        defaultsStarted = true;
    }
}

// Seconds. Covers a cache hit (~5 ms) up to a slow carrier call or retry.
const LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

// Known carriers. Anything else is reported as 'unknown' so a bad or hostile
// payload can never create new time series.
const CARRIERS = new Set(['MOCK_EXPRESS', 'SWIFT_POST']);

export function carrierLabel(code) {
    const value = typeof code === 'string' ? code.toUpperCase() : '';
    return CARRIERS.has(value) ? value : 'unknown';
}

export function statusClass(statusCode) {
    const n = Number(statusCode);
    return n >= 100 && n < 600 ? `${Math.floor(n / 100)}xx` : 'unknown';
}

// ---- HTTP ---------------------------------------------------------------

export const httpRequestsTotal = new client.Counter({
    name: 'shiphub_http_requests_total',
    help: 'HTTP requests completed, by route pattern and status class',
    labelNames: ['method', 'route', 'status_class'],
    registers: [registry],
});

export const httpRequestDuration = new client.Histogram({
    name: 'shiphub_http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status_class'],
    buckets: LATENCY_BUCKETS,
    registers: [registry],
});

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);

/**
 * The route *pattern* (e.g. /webhooks/:carrier), never the raw URL.
 * Requests that matched no route (404s, scanners) all share 'unmatched'.
 */
export function routeLabel(req) {
    if (req.metricsRoute) return req.metricsRoute;
    return 'unmatched';
}

/**
 * Express middleware placed before the routers: remembers the matched route
 * pattern when the response is sent, because Express resets req.baseUrl once
 * the router stack unwinds.
 */
export function captureRoute(req, res, next) {
    const end = res.end;
    res.end = function patchedEnd(...args) {
        if (req.route?.path && typeof req.route.path === 'string') {
            req.metricsRoute = `${req.baseUrl || ''}${req.route.path}` || '/';
        }
        return end.apply(this, args);
    };
    next();
}

export function recordHttpRequest(req, statusCode, durationSeconds) {
    const labels = {
        method: METHODS.has(req.method) ? req.method : 'OTHER',
        route: routeLabel(req),
        status_class: statusClass(statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, durationSeconds);
}

// ---- GraphQL ------------------------------------------------------------

// GraphQL returns HTTP 200 even when a resolver fails, so HTTP status alone
// would hide most API errors. This counts each operation's outcome.
export const graphqlOperationsTotal = new client.Counter({
    name: 'shiphub_graphql_operations_total',
    help: 'GraphQL operations executed, by operation type and outcome',
    labelNames: ['operation_type', 'outcome'],
    registers: [registry],
});

const OPERATION_TYPES = new Set(['query', 'mutation', 'subscription']);

export function recordGraphqlOperation(operationType, hasErrors) {
    graphqlOperationsTotal.inc({
        operation_type: OPERATION_TYPES.has(operationType) ? operationType : 'unknown',
        outcome: hasErrors ? 'error' : 'success',
    });
}

// ---- Orders -------------------------------------------------------------

export const ordersCreatedTotal = new client.Counter({
    name: 'shiphub_orders_created_total',
    help: 'Order creation attempts, by outcome (created, replayed, rejected, failed)',
    labelNames: ['outcome'],
    registers: [registry],
});

/** 'rejected' for client errors (4xx), 'failed' for everything else. */
export function orderFailureOutcome(err) {
    const status = Number(err?.statusCode ?? err?.status ?? err?.extensions?.http?.status ?? 500);
    return status >= 400 && status < 500 ? 'rejected' : 'failed';
}

// ---- Labels -------------------------------------------------------------

export const labelsPurchasedTotal = new client.Counter({
    name: 'shiphub_labels_purchased_total',
    help: 'Shipping label purchases by sellers, by carrier and outcome (purchased, replayed, rejected, failed)',
    labelNames: ['carrier', 'outcome'],
    registers: [registry],
});

const LABEL_OUTCOMES = new Set(['purchased', 'replayed', 'rejected', 'failed']);

/** 'rejected' for client errors (4xx, e.g. foreign quote), 'failed' for the rest (carrier down, timeout). */
export function recordLabelPurchase(carrierCode, outcome) {
    labelsPurchasedTotal.inc({
        carrier: carrierLabel(carrierCode),
        outcome: LABEL_OUTCOMES.has(outcome) ? outcome : 'failed',
    });
}

// ---- Webhooks / queue processing ---------------------------------------

export const webhookProcessingDuration = new client.Histogram({
    name: 'shiphub_webhook_processing_duration_seconds',
    help: 'Time to process one carrier webhook message from SQS, in seconds',
    labelNames: ['carrier', 'outcome'],
    buckets: LATENCY_BUCKETS,
    registers: [registry],
});

export function recordWebhookProcessing(carrierCode, outcome, durationSeconds) {
    webhookProcessingDuration.observe(
        { carrier: carrierLabel(carrierCode), outcome },
        durationSeconds,
    );
}

/**
 * SQS queue depth, read from SQS when Prometheus scrapes.
 * `readAttributes` returns the SQS attribute map for the queue.
 * If SQS cannot be read, the series is removed (shows as "no data") rather
 * than keeping a stale number, and `onError` is called.
 */
export function registerQueueDepth({ queue, readAttributes, onError = () => {} }) {
    const STATES = {
        visible: 'ApproximateNumberOfMessages',
        in_flight: 'ApproximateNumberOfMessagesNotVisible',
        delayed: 'ApproximateNumberOfMessagesDelayed',
    };

    return new client.Gauge({
        name: 'shiphub_sqs_queue_depth',
        help: 'Approximate number of messages in the SQS queue, by state',
        labelNames: ['queue', 'state'],
        registers: [registry],
        async collect() {
            try {
                const attributes = await readAttributes(Object.values(STATES));
                for (const [state, attribute] of Object.entries(STATES)) {
                    this.set({ queue, state }, Number(attributes?.[attribute] ?? 0));
                }
            } catch (error) {
                this.reset();
                onError(error);
            }
        },
    });
}

// ---- Caches (Redis) -----------------------------------------------------

const CACHES = new Set(['rates', 'tracking']);
const cacheLabel = (name) => (CACHES.has(name) ? name : 'unknown');

// result: hit | miss | error. An error is also served as a miss, but is
// counted on its own so a Redis outage does not look like a cold cache.
export const cacheRequestsTotal = new client.Counter({
    name: 'shiphub_cache_requests_total',
    help: 'Cache lookups, by cache and result (hit, miss, error)',
    labelNames: ['cache', 'result'],
    registers: [registry],
});

export const cacheInvalidationsTotal = new client.Counter({
    name: 'shiphub_cache_invalidated_keys_total',
    help: 'Cache keys removed by invalidation, by cache and reason',
    labelNames: ['cache', 'reason'],
    registers: [registry],
});

const RESULTS = new Set(['hit', 'miss', 'error']);
const INVALIDATION_REASONS = new Set(['shipment_updated', 'carrier_rates_changed', 'carrier_disabled', 'carrier_enabled']);

export function recordCacheLookup(cache, result) {
    cacheRequestsTotal.inc({ cache: cacheLabel(cache), result: RESULTS.has(result) ? result : 'error' });
}

export function recordCacheInvalidation(cache, reason, keys = 1) {
    if (keys <= 0) return;
    cacheInvalidationsTotal.inc(
        { cache: cacheLabel(cache), reason: INVALIDATION_REASONS.has(reason) ? reason : 'other' },
        keys,
    );
}

// ---- Exposition ---------------------------------------------------------

// ---- CQRS projections -----------------------------------------------------

const PROJECTION_EVENT_TYPES = new Set(['OrderCreated', 'ShipmentStatusChanged']);
const projectionEventLabel = (type) => (PROJECTION_EVENT_TYPES.has(type) ? type : 'unknown');

export const projectionLagSeconds = new client.Gauge({
    name: 'shiphub_projection_lag_seconds',
    help: 'Lag of the last event applied to a read model, in seconds',
    labelNames: ['projection'],
    registers: [registry],
});

export const projectionLagDuration = new client.Histogram({
    name: 'shiphub_projection_lag_duration_seconds',
    help: 'Distribution of projection lag, in seconds',
    labelNames: ['projection'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120],
    registers: [registry],
});

// outcome: applied | stale_skipped | ignored | failure
export const projectionEventsTotal = new client.Counter({
    name: 'shiphub_projection_events_total',
    help: 'Events handled by a projection, by outcome',
    labelNames: ['projection', 'event_type', 'outcome'],
    registers: [registry],
});

export function recordProjection(projection, eventType, outcome, lagSeconds) {
    projectionEventsTotal.inc({ projection, event_type: projectionEventLabel(eventType), outcome });
    if (Number.isFinite(lagSeconds) && lagSeconds >= 0) {
        projectionLagSeconds.set({ projection }, lagSeconds);
        projectionLagDuration.observe({ projection }, lagSeconds);
    }
}

// ---- Shipment search (OpenSearch) ------------------------------------------

// index: shipments | orders. operation: create (full document) | update (changed fields only)
const SEARCH_INDEXES = new Set(['shipments', 'orders']);
const searchIndexLabel = (index) => (SEARCH_INDEXES.has(index) ? index : 'unknown');
const SEARCH_OPERATIONS = new Set(['create', 'update']);
const searchOperationLabel = (op) => (SEARCH_OPERATIONS.has(op) ? op : 'unknown');

// Time from the source write (shipment updated_at in Postgres, or the order
// event's occurredAt) until OpenSearch acknowledged the document: how far search can lag behind the source of
// truth. The document becomes searchable at the next index refresh (≤1 s).
export const searchIndexLatency = new client.Histogram({
    name: 'shiphub_search_index_latency_seconds',
    help: 'Time from the source write to OpenSearch acknowledging the document, in seconds',
    labelNames: ['index', 'operation'],
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [registry],
});

// outcome: success | failure (repaired by npm run search:rebuild-shipments / search:rebuild-orders)
export const searchIndexWritesTotal = new client.Counter({
    name: 'shiphub_search_index_writes_total',
    help: 'Search index writes, by index, operation and outcome',
    labelNames: ['index', 'operation', 'outcome'],
    registers: [registry],
});

/** writtenAt: when the source data was written (Date or ISO string). */
export function recordSearchIndexWrite(index, operation, outcome, writtenAt) {
    const labels = { index: searchIndexLabel(index), operation: searchOperationLabel(operation) };
    searchIndexWritesTotal.inc({ ...labels, outcome: outcome === 'success' ? 'success' : 'failure' });
    if (outcome !== 'success' || !writtenAt) return;
    const lagSeconds = (Date.now() - new Date(writtenAt).getTime()) / 1000;
    if (Number.isFinite(lagSeconds) && lagSeconds >= 0) searchIndexLatency.observe(labels, lagSeconds);
}

export async function metricsHandler(_req, res) {
    try {
        res.setHeader('Content-Type', registry.contentType);
        res.end(await registry.metrics());
    } catch {
        res.statusCode = 500;
        res.end('Could not collect metrics\n');
    }
}

/**
 * Workers have no web server, so they serve /metrics on their own port.
 * Only GET /metrics is answered.
 */
export function startMetricsServer(port) {
    const server = http.createServer((req, res) => {
        if (req.method === 'GET' && req.url?.split('?')[0] === '/metrics') {
            void metricsHandler(req, res);
            return;
        }
        res.statusCode = 404;
        res.end();
    });

    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, () => {
            server.off('error', reject);
            resolve({
                port: server.address().port,
                close: () => new Promise((done) => server.close(() => done())),
            });
        });
    });
}

// ---- Known series start at 0 ---------------------------------------------

/**
 * A labelled counter only exists after its first increment, and the
 * CloudWatch EMF exporter sends counters as the change between two scrapes:
 * the very first increment of a new series would never reach CloudWatch.
 * Starting the known series at 0 fixes that (and the dashboard shows 0, not
 * "no data"). Only the real carriers, never 'unknown'.
 *   process 'api':    orders, labels, GraphQL outcomes
 *   process 'worker': carrier webhook processing
 */
export function primeBusinessSeries(process) {
    if (process === 'api') {
        for (const outcome of ['created', 'replayed', 'rejected', 'failed']) ordersCreatedTotal.inc({ outcome }, 0);
        for (const carrier of CARRIERS) {
            for (const outcome of LABEL_OUTCOMES) labelsPurchasedTotal.inc({ carrier, outcome }, 0);
        }
        for (const outcome of ['success', 'error']) {
            for (const operation_type of OPERATION_TYPES) graphqlOperationsTotal.inc({ operation_type, outcome }, 0);
        }
    }
    if (process === 'worker') {
        for (const carrier of CARRIERS) {
            for (const outcome of ['success', 'duplicate', 'failure']) webhookProcessingDuration.zero({ carrier, outcome });
        }
    }
}

