import { logger } from '../lib/logger.js';

export function errorHandler(error, req, res, _next) {
    const statusCode = error.statusCode ?? 500;

    // Expected 4xx answers are already logged by the request logger.
    if (statusCode >= 500) {
        logger.error('HTTP request failed', {
            event: 'http.error',
            method: req.method,
            path: req.originalUrl.split('?')[0],
            statusCode,
            outcome: 'failure',
            error,
        });
    }

    res.status(statusCode).json({
        success: false,
        message: error.statusCode ? error.message : 'Internal server error',
    });
}
