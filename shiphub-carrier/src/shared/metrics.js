import http from "node:http";
import client from "prom-client";

/**
 * Prometheus metrics for shiphub-carrier and shiphub-carrier-worker, in the
 * same style as shiphub-api (src/core/observability/metrics.js).
 *
 * Label rule: every label value comes from a small, fixed set. Never a
 * shipment, tracking number, reference or correlation ID: those go in logs.
 * Served on /metrics (API port 4000; workers on METRICS_PORT, default 9464).
 * The ALB never routes to the carrier, and the security group allows the
 * ports only from other ShipHub tasks, so /metrics is not reachable from outside.
 */

export const registry = new client.Registry();

let defaultsStarted = false;

/** Call once at process start with the same name the logger uses. */
export function initMetrics(service) {
    registry.setDefaultLabels({ service });
    if (!defaultsStarted) {
        client.collectDefaultMetrics({ register: registry });
        defaultsStarted = true;
    }
}

const CARRIERS = new Set(["MOCK_EXPRESS", "SWIFT_POST"]);

export function carrierLabel(code) {
    const value = typeof code === "string" ? code.toUpperCase() : "";
    return CARRIERS.has(value) ? value : "unknown";
}

// The statuses in migrations/001; anything else is 'unknown'.
const STATUSES = new Set([
    "LABEL_CREATED", "PICKED_UP", "IN_TRANSIT", "AT_TRANSIT_HUB",
    "AT_DESTINATION_HUB", "OUT_FOR_DELIVERY", "DELIVERY_ATTEMPT_FAILED",
    "RETURN_INITIATED", "DELIVERED", "RETURNED", "CANCELLED",
]);

const statusLabel = (status) => (STATUSES.has(status) ? status : "unknown");

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

// ---- Labels (shipments booked) -------------------------------------------

export const labelsTotal = new client.Counter({
    name: "shiphub_carrier_labels_total",
    help: "Shipment bookings (labels) answered by the carrier, by outcome",
    labelNames: ["carrier", "outcome"],
    registers: [registry],
});

/** outcome: created | replayed (same reference again) | rejected | error */
export function recordLabel(carrier, outcome) {
    labelsTotal.inc({
        carrier: carrierLabel(carrier),
        outcome: oneOf(outcome, ["created", "replayed", "rejected", "error"], "error"),
    });
}

// ---- Tracking status changes ----------------------------------------------

export const statusChangesTotal = new client.Counter({
    name: "shiphub_carrier_status_changes_total",
    help: "Shipment status changes made by the tracking worker",
    labelNames: ["carrier", "status"],
    registers: [registry],
});

export function recordStatusChange(carrier, status) {
    statusChangesTotal.inc({ carrier: carrierLabel(carrier), status: statusLabel(status) });
}

// ---- Webhook deliveries to ShipHub ----------------------------------------

export const webhookDeliveriesTotal = new client.Counter({
    name: "shiphub_carrier_webhook_deliveries_total",
    help: "Webhook delivery attempts to shiphub-api, by outcome",
    labelNames: ["carrier", "outcome"],
    registers: [registry],
});

/** outcome: delivered | failed (this attempt; it is retried until maxAttempts) */
export function recordWebhookDelivery(carrier, outcome) {
    webhookDeliveriesTotal.inc({
        carrier: carrierLabel(carrier),
        outcome: oneOf(outcome, ["delivered", "failed"], "failed"),
    });
}

// ---- Known series start at 0 -----------------------------------------------

/**
 * The CloudWatch EMF exporter sends counters as the change between scrapes,
 * so the first increment of a series that did not exist yet would be lost.
 * The worker starts the series CloudWatch receives at 0 (real carriers only;
 * the statuses the collector keeps: DELIVERED, DELIVERY_ATTEMPT_FAILED, RETURNED).
 */
export function primeWorkerSeries() {
    for (const carrier of CARRIERS) {
        for (const outcome of ["delivered", "failed"]) webhookDeliveriesTotal.inc({ carrier, outcome }, 0);
        for (const status of ["DELIVERED", "DELIVERY_ATTEMPT_FAILED", "RETURNED"]) statusChangesTotal.inc({ carrier, status }, 0);
    }
}

// ---- Serving --------------------------------------------------------------

export async function metricsHandler(_req, res) {
    try {
        res.setHeader("Content-Type", registry.contentType);
        res.end(await registry.metrics());
    } catch {
        res.statusCode = 500;
        res.end("Could not collect metrics\n");
    }
}

/** Workers have no web server, so they answer GET /metrics on their own port. */
export function startMetricsServer(port) {
    const server = http.createServer((req, res) => {
        if (req.method === "GET" && req.url?.split("?")[0] === "/metrics") {
            void metricsHandler(req, res);
            return;
        }
        res.statusCode = 404;
        res.end();
    });

    return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, () => {
            server.off("error", reject);
            resolve({
                port: server.address().port,
                close: () => new Promise((done) => server.close(() => done())),
            });
        });
    });
}
