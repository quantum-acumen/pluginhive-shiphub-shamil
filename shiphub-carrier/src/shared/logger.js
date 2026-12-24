import { getCorrelationId } from "./correlation-context.js";
import { getTraceIds } from "./tracing.js";

/**
 * Structured JSON logger: one JSON object per line, the same fields as
 * shiphub-api and shiphub-tracking (docs/architecture/logging.md), so one
 * CloudWatch Logs Insights query covers every service:
 *
 *   logger.info("Webhook delivered", { event: "webhook.delivered", eventId });
 *
 * Core fields: timestamp, level, service, message, plus correlationId when
 * one is in scope and traceId / spanId when a trace is active.
 * Older call styles still work: logger.error("Failed:", error) puts the
 * error under `error`; extra strings are joined into the message.
 *
 * The level is read from LOG_LEVEL directly (not config/env.js), so this
 * module can be used before the configuration is loaded or when it fails.
 */

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

const CORE_FIELDS = new Set(["timestamp", "level", "service", "message"]);

// Any key that looks like it holds a credential is replaced, at any depth.
const SECRET_KEY = /pass(word|wd)?$|secret|token|authorization|cookie|api[-_]?key|credential|signature|private[-_]?key|session|jwt/i;

const MAX_DEPTH = 6;
const MAX_STRING = 2000;

function defaultServiceName() {
    if (process.env.SERVICE_NAME) return process.env.SERVICE_NAME;
    return /worker\.js$/.test(process.argv[1] ?? "") ? "shiphub-carrier-worker" : "shiphub-carrier";
}

let serviceName = defaultServiceName();

/** Override the service name, e.g. in tests. */
export function setLogService(name) {
    if (name) serviceName = name;
}

function threshold() {
    const level = String(process.env.LOG_LEVEL ?? "info").toLowerCase();
    return LEVELS[level] ?? LEVELS.info;
}

function truncate(text) {
    return text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}…[truncated]` : text;
}

export function serializeError(error) {
    if (!(error instanceof Error)) return sanitize(error);

    const out = { name: error.name, message: truncate(String(error.message ?? "")) };
    for (const key of ["code", "status", "statusCode"]) {
        if (error[key] !== undefined) out[key] = error[key];
    }
    if (error.stack) out.stack = truncate(error.stack);
    return out;
}

/** Copy a value into plain JSON-safe data, redacting secret keys. */
export function sanitize(value, depth = 0, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    if (typeof value === "string") return truncate(value);
    if (typeof value === "bigint") return value.toString();
    if (typeof value !== "object") return typeof value === "function" ? undefined : value;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
    if (value instanceof Error) return serializeError(value);
    if (Buffer.isBuffer(value)) return `[Buffer ${value.length} bytes]`;
    if (seen.has(value)) return "[Circular]";
    if (depth >= MAX_DEPTH) return "[Truncated]";

    seen.add(value);
    if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1, seen));

    const out = {};
    for (const [key, item] of Object.entries(value)) {
        out[key] = SECRET_KEY.test(key) ? "[REDACTED]" : sanitize(item, depth + 1, seen);
    }
    return out;
}

/** Turn (message, ...rest) into one record, whatever the call style. */
export function buildRecord(level, args) {
    const [first, ...rest] = args;
    const words = [];
    const fields = {};

    if (first instanceof Error) {
        words.push(first.message);
        fields.error = serializeError(first);
    } else if (first !== null && typeof first === "object") {
        Object.assign(fields, first);
    } else if (first !== undefined) {
        words.push(String(first));
    }

    for (const item of rest) {
        if (item instanceof Error) fields.error = serializeError(item);
        else if (item !== null && typeof item === "object") Object.assign(fields, item);
        else if (item !== undefined) words.push(String(item));
    }

    const record = {
        timestamp: new Date().toISOString(),
        level,
        service: serviceName,
        message: truncate(words.join(" ").trim() || "(no message)"),
    };

    const correlationId = getCorrelationId();
    if (correlationId) record.correlationId = correlationId;

    const ids = getTraceIds();
    if (ids) Object.assign(record, ids);

    for (const [key, value] of Object.entries(sanitize(fields) ?? {})) {
        if (!CORE_FIELDS.has(key) && value !== undefined) record[key] = value;
    }

    return record;
}

function write(level, args) {
    if (LEVELS[level] < threshold()) return;
    const line = JSON.stringify(buildRecord(level, args));
    if (level === "error" || level === "warn") process.stderr.write(`${line}\n`);
    else process.stdout.write(`${line}\n`);
}

export const logger = {
    debug: (...args) => write("debug", args),
    info: (...args) => write("info", args),
    warn: (...args) => write("warn", args),
    error: (...args) => write("error", args),
};
