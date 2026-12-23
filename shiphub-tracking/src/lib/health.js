/**
 * Liveness and readiness checks. Documented in docs/architecture/health.md.
 * shiphub-api has the same file at src/core/observability/health.js (keep the two in step).
 *
 * - Liveness  (GET /health/live):  the process is up and the event loop answers.
 *   Never touches a dependency, so a database outage does not get the
 *   container restarted.
 * - Readiness (GET /health/ready, and GET /health): every *required*
 *   dependency answered within its timeout. 503 otherwise, so a load
 *   balancer stops sending traffic. Optional dependencies (Redis) are
 *   reported but never fail readiness.
 */

const DEFAULT_TIMEOUT_MS = 1500;

function withTimeout(promise, timeoutMs) {
    let timer;
    const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * checks: [{ name, required = true, run: async () => void, cacheMs = 0 }]
 * `cacheMs` keeps a result for that long so frequent probes do not turn into
 * one AWS call each (SQS is billed and rate limited per request).
 */
export function createHealth({ service, checks, timeoutMs = DEFAULT_TIMEOUT_MS, now = () => Date.now() }) {
    const startedAt = now();
    const cache = new Map();

    async function runCheck(check) {
        const cached = cache.get(check.name);
        if (cached && now() - cached.at < (check.cacheMs ?? 0)) return cached.result;

        const begin = now();
        let result;
        try {
            await withTimeout(Promise.resolve().then(check.run), check.timeoutMs ?? timeoutMs);
            result = { status: 'up', latencyMs: now() - begin };
        } catch (error) {
            result = { status: 'down', latencyMs: now() - begin, error: error.message };
        }
        result.required = check.required !== false;

        cache.set(check.name, { at: now(), result });
        return result;
    }

    async function readiness() {
        const results = await Promise.all(checks.map(runCheck));
        const byName = Object.fromEntries(checks.map((check, i) => [check.name, results[i]]));
        const ready = results.every((r) => !r.required || r.status === 'up');
        const degraded = ready && results.some((r) => r.status !== 'up');

        return {
            httpStatus: ready ? 200 : 503,
            body: {
                status: ready ? (degraded ? 'degraded' : 'ok') : 'unavailable',
                service,
                checks: byName,
                uptimeSeconds: Math.round((now() - startedAt) / 1000),
            },
        };
    }

    function liveHandler(_req, res) {
        res.status(200).json({
            status: 'ok',
            service,
            uptimeSeconds: Math.round((now() - startedAt) / 1000),
        });
    }

    async function readyHandler(_req, res) {
        const { httpStatus, body } = await readiness();
        res.status(httpStatus).json(body);
    }

    return { readiness, liveHandler, readyHandler };
}

/** Mounts GET /health/live, GET /health/ready and GET /health (= ready). */
export function mountHealth(app, health) {
    app.get('/health/live', health.liveHandler);
    app.get('/health/ready', health.readyHandler);
    app.get('/health', health.readyHandler);
}
