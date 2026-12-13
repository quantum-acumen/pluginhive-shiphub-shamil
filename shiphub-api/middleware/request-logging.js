import { performance } from 'node:perf_hooks';
import { logger } from '../lib/logger.js';

// One line per finished request. Only method, path (no query string, which
// can carry tokens), status and duration: never bodies or headers.
export const requestLogger = (req, res, next) => {
    const startedAt = performance.now();

    res.on('finish', () => {
        const statusCode = res.statusCode;
        const path = req.originalUrl.split('?')[0];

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
            durationMs: Math.round(performance.now() - startedAt),
            outcome: statusCode >= 400 ? 'failure' : 'success',
        });
    });

    next();
};
