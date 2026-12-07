import { GraphQLError } from 'graphql';
import { HttpError } from '../lib/http-error.js';
import { isDatabaseUnavailable } from '../middleware/error-handler.js';

export function createAppError(message, code, httpStatus, extra = {}) {
  return new GraphQLError(message, {
    extensions: {
      code,
      http: { status: httpStatus },
      ...extra,
    },
  });
}

export const validationError = (message, fields = {}) =>
  createAppError(message, 'BAD_USER_INPUT', 400, { fields });

const STATUS_TO_GQL_CODE = {
  400: 'BAD_USER_INPUT',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  503: 'SERVICE_UNAVAILABLE',
};

/**
 * GraphQL formatError hook — reuses isDatabaseUnavailable and HttpError
 * from your REST layer so both APIs behave identically.
 */
export function toGraphQLError(formattedError, error) {
  const original = error?.originalError ?? error;

  // 1. Already formatted via createAppError / validationError
  if (original instanceof GraphQLError && original.extensions?.http) {
    return formattedError;
  }

  // 2. Reuse the exact same Mongo + PostgreSQL outage check from error-handler.js
  if (isDatabaseUnavailable(original)) {
    return createAppError(
      'Database service unavailable. Please try again later.',
      'SERVICE_UNAVAILABLE',
      503
    );
  }

  // 3. Translate service-layer HttpError into GraphQLError
  if (original instanceof HttpError) {
    const code = original.code || STATUS_TO_GQL_CODE[original.statusCode] || 'INTERNAL_SERVER_ERROR';
    return createAppError(original.message, code, original.statusCode, {
      ...(original.details && { details: original.details }),
      ...(original.fields && { fields: original.fields }),
    });
  }

  // 4. Hide internal stack traces in production
  if (process.env.NODE_ENV === 'production') {
    return createAppError('Internal server error', 'INTERNAL_SERVER_ERROR', 500);
  }

  return formattedError;
}
