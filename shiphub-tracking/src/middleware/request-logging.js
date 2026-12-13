import { performance } from 'node:perf_hooks';
import { logger } from '../lib/logger.js';
import { recordHttpRequest } from '../lib/metrics.js';

// One line per finished request. Only method, path (no query string, which
// can carry tokens), status and duration: never bodies or headers.
export const requestLogger = (req, res, next) => {
    const startedAt = performance.now();

    res.on('finish', () => {
        const statusCode = res.statusCode;
        const path = req.originalUrl.split('?')[0];
        const durationMs = performance.now() - startedAt;

        recordHttpRequest(req, statusCode, durationMs / 1000);

        // Healthchecks run every few seconds; only show them when they fail.
        const level = statusCode >= 500 ? 'error'
            : statusCode >= 400 ? 'warn'
                : path === '/health' ? 'debug'
                    : 'info';

        logger[level]('HTTP request completed', {
            event: 'http.request',
            method: req.method,
            path,
            statusCode,
            durationMs: Math.round(durationMs),
            outcome: statusCode >= 400 ? 'failure' : 'success',
        });
    });

    next();
};
