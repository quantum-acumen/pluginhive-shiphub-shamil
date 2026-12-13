/**
 * Failure injection for testing ShipHub's retries and circuit breaker.
 * CARRIER_FAIL_RATE (0..1) is the share of carrier API calls that get a
 * 503 with Retry-After: 1. Off by default; /health is never failed.
 */
export function failureInjection({ rate = Number(process.env.CARRIER_FAIL_RATE ?? 0), random = Math.random } = {}) {
    return (req, res, next) => {
        if (rate > 0 && req.path !== "/health" && random() < rate) {
            res.set("Retry-After", "1");
            return res.status(503).json({
                error: { code: "INJECTED_FAILURE", message: "Simulated carrier outage" },
            });
        }
        next();
    };
}
