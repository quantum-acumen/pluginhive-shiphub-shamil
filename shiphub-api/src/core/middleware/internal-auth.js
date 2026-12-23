import crypto from 'node:crypto';
import { config } from '../config/config.js';

export function requireInternalKey(req, res, next) {
    const expectedKey = config.apiInternalKey;
    const providedKey = req.headers['x-internal-key'];

    if (!expectedKey || typeof providedKey !== 'string') {
        return res.status(401).json({ error: 'Unauthorized internal call' });
    }

    const expectedBuf = Buffer.from(expectedKey);
    const providedBuf = Buffer.from(providedKey);

    const isMatch =
        expectedBuf.length === providedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, providedBuf);

    if (!isMatch) {
        return res.status(401).json({ error: 'Unauthorized internal call' });
    }

    next();
}
