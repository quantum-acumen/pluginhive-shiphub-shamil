import express from "express";

import mockExpressRoutes from "./modules/mock-express/routes.js";
import swiftPostRoutes from "./modules/swift-post/routes.js";

import { errorHandler } from "./middlewares/error-middleware.js";
import { failureInjection } from "./middlewares/failure-injection.js";
import { correlationMiddleware } from "./shared/correlation-context.js";
import { logger } from "./shared/logger.js";
import { metricsHandler } from "./shared/metrics.js";

// Scrapes and health checks would drown the request log.
const QUIET_PATHS = new Set(["/health", "/metrics"]);


const app = express();

app.disable("x-powered-by");

app.use(express.json({
    limit: "100kb"
}));

// Before everything else, so every log line of the request carries the ID.
app.use(correlationMiddleware());

// One line per request, with the caller's correlation ID.
app.use((req, res, next) => {
    if (QUIET_PATHS.has(req.path)) return next();

    const startedAt = process.hrtime.bigint();
    // Read now: inside a mounted router req.path loses the mount prefix.
    const path = req.path;

    res.on("finish", () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        const level = res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";

        logger[level]("HTTP request completed", {
            event: "http.request",
            method: req.method,
            path,
            statusCode: res.statusCode,
            durationMs: Math.round(durationMs),
        });
    });

    next();
});

// Internal only: the ALB never routes to the carrier.
app.get("/metrics", metricsHandler);

app.get("/", (req, res) => {
    res.json({
        success: true,
        service: "Mock Carrier Simulator"
    });
});

app.get("/health", (req, res) => {
    res.json({
        success: true,
        status: "healthy"
    });
});

// Off unless CARRIER_FAIL_RATE is set; used to test retries and the breaker.
app.use(failureInjection());

app.use("/mock-express", mockExpressRoutes);

app.use("/swift-post", swiftPostRoutes);

app.use((req, res) => {
    res.status(404).json({
        error: {
            code: "ROUTE_NOT_FOUND",
            message: "Endpoint does not exist"
        }
    });
});

app.use(errorHandler);

export default app;