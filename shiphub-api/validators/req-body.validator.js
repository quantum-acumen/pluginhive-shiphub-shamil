
import { validationError } from "../errors/app.errors.js";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Validates and scans a request body recursively.
 *
 * @param {Object} body - Request body object (req.body should be passed here)
 * @param {Object} options - Configuration for validation
 * @param {Object} [options.schema] - Expected types for top-level fields
 * @param {string[]} [options.required] - Required top-level field names
 */
export function validateReqBody(body, options = {}) {
    const {
        schema = {},
        required = [],
    } = options;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw validationError("Request body must be a valid JSON object");
    }

    // 1. Check required fields
    for (const field of required) {
        const value = body[field];

        if (
            value === undefined ||
            value === null ||
            isEmptyString(value)
        ) {
            throw validationError(`${field} is required`);
        }
    }

    // 2. Validate specified field types
    for (const [field, expectedType] of Object.entries(schema)) {
        const value = body[field];

        // Skip optional fields that were not provided
        if (value === undefined || value === null) continue;

        switch (expectedType) {
            case "array":
                if (!Array.isArray(value)) {
                    throw validationError(`${field} must be an array`);
                }
                break;

            case "number":
                if (typeof value !== "number" || !Number.isFinite(value)) {
                    throw validationError(`${field} must be a valid number`);
                }
                break;

            case "string":
                if (typeof value !== "string") {
                    throw validationError(`${field} must be a string`);
                }
                break;

            case "object":
                if (typeof value !== "object" || Array.isArray(value)) {
                    throw validationError(`${field} must be an object`);
                }
                break;

            case "boolean":
                if (typeof value !== "boolean") {
                    throw validationError(`${field} must be a boolean`);
                }
                break;

            default:
                throw new TypeError(
                    `Unsupported validation type: ${expectedType}`
                );
        }
    }

    // 3. Recursively check for dangerous object keys
    scanObj("body", body);

    return true;
}

const scanObj = (path, value) => {
    if (value === null || typeof value !== "object") return;

    // Handle arrays recursively
    if (Array.isArray(value)) {
        value.forEach((item, index) => {
            scanObj(`${path}[${index}]`, item);
        });
        return;
    }

    // Handle objects recursively
    for (const [key, val] of Object.entries(value)) {
        if (DANGEROUS_KEYS.has(key)) {
            throw validationError(`Invalid field key: ${key}`);
        }

        scanObj(`${path}.${key}`, val);
    }
};

const isEmptyString = (value) =>
    typeof value === "string" && value.trim() === "";
