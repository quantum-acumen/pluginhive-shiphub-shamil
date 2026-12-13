
const MONGO_UNAVAILABLE_ERRORS = new Set([
  'MongoServerSelectionError',
  'MongooseServerSelectionError',
  'MongoNetworkError',
  'MongoNotConnectedError',
]);

const TRANSIENT_CODES = new Set([
  // Network / Socket errors
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  // PostgreSQL connection & server shutdown errors
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
]);

export const isDatabaseUnavailable = (err) => {
  if (!err) return false;
  return (
    MONGO_UNAVAILABLE_ERRORS.has(err.name) ||
    err.message?.includes('buffering timed out') ||
    TRANSIENT_CODES.has(err.code) ||
    Boolean(err.cause && TRANSIENT_CODES.has(err.cause.code))
  );
};

export function createErrorHandler({ isProduction = false, logger = console } = {}) {
    return function errorHandler(err, req, res, next) {
        if (res.headersSent) {
            return next(err);
        }

        // The correlation ID doubles as the request ID clients can quote.
        const requestId = req.correlationId || req.id;

        let statusCode = err.statusCode || err.status || 500;
        let message = err.message || 'Internal Server Error';
        let details = err.details || null;
        let fields = err.fields || null;
        let isOperational = Boolean(err.isOperational || (statusCode >= 400 && statusCode < 500));

        // 1. Handle malformed JSON body from express.json()
        if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
            statusCode = 400;
            message = 'Malformed JSON in request body';
            isOperational = true;
        }

        // 2. Handle MongoDB or PostgreSQL outage / transient network errors
        if (isDatabaseUnavailable(err)) {
            statusCode = 503;
            message = 'Database service unavailable. Please try again later.';
            isOperational = true;
        }

        // 3. Sanitize unexpected 500s so raw DB/stack errors never leak to clients
        if (statusCode >= 500 && !isOperational) {
            statusCode = 500;

            logger.error('Unexpected 500 Internal Server Error', {
                event: 'http.error',
                method: req.method,
                path: req.originalUrl.split('?')[0],
                statusCode,
                outcome: 'failure',
                error: err,
            });

            if (isProduction) {
                message = 'An unexpected error occurred. Please try again later.';
                details = null;
                fields = null;
            }
        } else if (statusCode >= 500) {
            // Known 5xx errors (like 503 DB outage)
            logger.error(message, {
                event: 'http.error',
                method: req.method,
                path: req.originalUrl.split('?')[0],
                statusCode,
                outcome: 'failure',
                error: err,
            });
        }

        res.status(statusCode).json({
            error: message,
            requestId,
            ...(details && { details }),
            ...(fields && { fields }),
            ...(!isProduction && statusCode >= 500 && { stack: err.stack }),
        });
    };
}

