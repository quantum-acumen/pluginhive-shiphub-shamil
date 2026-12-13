import { logger } from '../lib/logger.js';

export function errorHandler(error, _req, res, _next) {
    logger.error('HTTP request failed', {
        message: error.message,
        statusCode: error.statusCode ?? 500,
    });

    res.status(error.statusCode ?? 500).json({
        success: false,
        message: error.statusCode ? error.message : 'Internal server error',
    });
}
