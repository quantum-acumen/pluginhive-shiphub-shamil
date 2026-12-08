import { config } from "../config/config.js";

export function securityHeaders(req, res, next) {
    const headers = {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cache-Control': 'no-store',
    };

    if (config.isProd) {
        headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains; preload';
    }

    res.set(headers);

    const origin = req.get('origin');
    const isAllowedOrigin = Boolean(origin && config.allowedOrigins.includes(origin));

    if (isAllowedOrigin) {
        res.set({
            'Access-Control-Allow-Origin': origin,
            'Vary': 'Origin',
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key, X-Carrier-Timestamp, X-Carrier-Signature',
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
            'Access-Control-Max-Age': '600',
        });
    }

    if (req.method === 'OPTIONS') {
        return res.sendStatus(isAllowedOrigin ? 204 : 403);
    }

  return next();
}
