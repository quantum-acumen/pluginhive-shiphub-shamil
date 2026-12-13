export class HttpError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }

    static badRequest(message) {
        return new HttpError(400, message);
    }

    static notFound(message) {
        return new HttpError(404, message);
    }
}
