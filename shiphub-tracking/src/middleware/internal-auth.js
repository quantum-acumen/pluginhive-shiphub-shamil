import crypto from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Guards /internal/v1. Callers (shiphub-api) must send the shared
 * INTERNAL_API_KEY in `x-internal-key`. Fails closed: if the key is not
 * configured, every request is rejected.
 */
export function requireInternalKey(req, res, next) {
    const expectedKey = env.apiInternalKey;
    const providedKey = req.headers['x-internal-key'];

    if (!expectedKey || typeof providedKey !== 'string') {
        return res.status(401).json({ success: false, error: 'Unauthorized internal call' });
    }

    const expected = Buffer.from(expectedKey);
    const provided = Buffer.from(providedKey);

    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
        return res.status(401).json({ success: false, error: 'Unauthorized internal call' });
    }

    next();
}
