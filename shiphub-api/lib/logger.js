import { config } from '../config/config.js';
import { getCorrelationId } from './correlation-context.js';
import { getTraceIds } from './tracing.js';

/**
 * Structured JSON logger: one JSON object per line on stdout.
 * The fields are documented in docs/architecture/logging.md and are the same
 * in shiphub-tracking (keep the two files in step).
 *
 *   logger.info('Shipment booked', { event: 'shipment.booked', shipmentId, durationMs });
 *
 * Core fields (always present): timestamp, level, service, message,
 * plus correlationId when one is in scope and traceId / spanId when a
 * trace is active (docs/architecture/tracing.md). Secrets are redacted by key name.
 * Older call styles still work: logger.error('Failed:', error) or
 * logger.info('text', value) end up in message / error.
 */

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 };

// Fields the caller cannot overwrite.
const CORE_FIELDS = new Set(['timestamp', 'level', 'service', 'message']);

// Any key that looks like it holds a credential is replaced, at any depth.
const SECRET_KEY = /pass(word|wd)?$|secret|token|authorization|cookie|api[-_]?key|credential|signature|private[-_]?key|session|jwt/i;

// Credentials that turn up inside text (for example an error message).
const SECRET_IN_TEXT = [
    [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]'],
    [/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[REDACTED_JWT]'],
];

const MAX_DEPTH = 6;
const MAX_STRING = 2000;

export const REDACTED = '[REDACTED]';

let serviceName = process.env.SERVICE_NAME || 'shiphub-api';

/** Set once at process start, e.g. 'shiphub-worker'. */
export function setLogService(name) {
    if (name) serviceName = name;
}

function redactText(text) {
    let out = text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}…[truncated]` : text;
    for (const [pattern, replacement] of SECRET_IN_TEXT) out = out.replace(pattern, replacement);
    return out;
}

export function serializeError(error, depth = 0) {
    if (!(error instanceof Error)) {
        return typeof error === 'string' ? { message: redactText(error) } : sanitize(error, depth);
    }

    const out = { name: error.name, message: redactText(String(error.message ?? '')) };

    for (const key of ['code', 'kind', 'status', 'statusCode', 'retryable']) {
        if (error[key] !== undefined) out[key] = error[key];
    }
    if (error.stack) out.stack = redactText(error.stack);
    if (error.cause && depth < 2) out.cause = serializeError(error.cause, depth + 1);

    return out;
}

/** Copy a value into plain JSON-safe data, redacting secret keys. */
export function sanitize(value, depth = 0, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return redactText(value);
    if (typeof value === 'bigint') return value.toString();
    if (typeof value !== 'object') return typeof value === 'function' ? undefined : value;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
    if (value instanceof Error) return serializeError(value, depth);
    if (Buffer.isBuffer(value)) return `[Buffer ${value.length} bytes]`;
    if (seen.has(value)) return '[Circular]';
    if (depth >= MAX_DEPTH) return '[Truncated]';

    seen.add(value);

    if (Array.isArray(value)) {
        return value.slice(0, 50).map((item) => sanitize(item, depth + 1, seen));
    }

    const out = {};
    for (const [key, item] of Object.entries(value)) {
        if (SECRET_KEY.test(key)) {
            out[key] = REDACTED;
        } else if (key === 'error' || key === 'err') {
            out.error = serializeError(item, depth + 1);
        } else {
            const clean = sanitize(item, depth + 1, seen);
            if (clean !== undefined) out[key] = clean;
        }
    }
    return out;
}

const isPlainObject = (value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Error);

// Turn any argument list into { message, fields }.
function normalize(args) {
    let message;
    const fields = {};
    const extras = [];

    for (const arg of args) {
        if (arg instanceof Error) {
            if (fields.error === undefined) fields.error = arg;
            if (message === undefined) message = arg.message;
        } else if (typeof arg === 'string') {
            if (message === undefined) message = arg;
            else extras.push(arg);
        } else if (isPlainObject(arg)) {
            Object.assign(fields, arg);
        } else if (arg !== undefined) {
            extras.push(typeof arg === 'object' ? JSON.stringify(sanitize(arg)) : String(arg));
        }
    }

    if (message === undefined && typeof fields.message === 'string') message = fields.message;
    if (extras.length) message = [message ?? '', ...extras].join(' ').trim();

    return { message: message ?? '', fields };
}

export function createLogger({
    service = () => serviceName,
    level = () => config.logLevel,
    correlationId = getCorrelationId,
    traceIds = getTraceIds,
    write = (line) => process.stdout.write(`${line}\n`),
    now = () => new Date(),
} = {}) {
    const threshold = () => LEVELS[typeof level === 'function' ? level() : level] ?? LEVELS.info;

    function log(levelName, args) {
        if (LEVELS[levelName] < threshold()) return;

        const { message, fields } = normalize(args);
        const { correlationId: explicitId, ...rest } = sanitize(fields) ?? {};

        for (const key of CORE_FIELDS) delete rest[key];

        const entry = {
            timestamp: now().toISOString(),
            level: levelName,
            service: typeof service === 'function' ? service() : service,
            message: redactText(String(message)),
        };

        const id = explicitId ?? correlationId();
        if (id) entry.correlationId = id;

        // Links this line to its trace in Jaeger.
        const ids = traceIds();
        if (ids) {
            entry.traceId = ids.traceId;
            entry.spanId = ids.spanId;
        }

        try {
            write(JSON.stringify({ ...entry, ...rest }));
        } catch {
            write(JSON.stringify({ ...entry, logError: 'Could not serialize log fields' }));
        }
    }

    return {
        debug: (...args) => log('debug', args),
        info: (...args) => log('info', args),
        warn: (...args) => log('warn', args),
        error: (...args) => log('error', args),
    };
}

export const logger = createLogger();
