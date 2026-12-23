import { HttpError } from '../errors/http-error.js';

export function notFoundHandler(req, _res, next) {
  next(HttpError.notFound(`Route not found: ${req.method} ${req.originalUrl}`, {
    code: 'ROUTE_NOT_FOUND',
  }));
}
