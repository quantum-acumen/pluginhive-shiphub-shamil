import {
    CORRELATION_HEADER,
    resolveCorrelationId,
    runWithCorrelation,
} from '../observability/correlation-context.js';

// Use the incoming correlation ID, or create one when there is none.
export function correlationId(req, res, next) {
    const id = resolveCorrelationId(req.get(CORRELATION_HEADER));

    req.correlationId = id;
    res.setHeader(CORRELATION_HEADER, id);

    runWithCorrelation(id, next);
}
