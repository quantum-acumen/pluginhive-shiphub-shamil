export class HttpError extends Error {
    constructor(statusCode, message, { code = null, details = null, cause = null } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = 'HttpError';
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
        this.isOperational = true;

        Error.captureStackTrace?.(this, this.constructor);
    }

    static badRequest(message = 'Bad request', options) {
        return new HttpError(400, message, options);
    }

    static unauthorized(message = 'Unauthorized', options) {
        return new HttpError(401, message, options);
    }

    static forbidden(message = 'Forbidden', options) {
        return new HttpError(403, message, options);
    }

    static notFound(message = 'Not found', options) {
        return new HttpError(404, message, options);
    }

    static conflict(message = 'Conflict', options) {
        return new HttpError(409, message, options);
    }

    static serviceUnavailable(message = 'Service temporarily unavailable', options) {
        return new HttpError(503, message, options);
    }
}
