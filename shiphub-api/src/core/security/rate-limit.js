import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

// 1. Strict limiter for login / signup / refresh-token endpoints
export const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20,                  // Max 20 attempts per IP per 15 mins
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts, please try again later.' },
});

// 2. General limiter for /graphql (keyed by sellerId if logged in, otherwise IP)
export const graphqlLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 120,            // 120 requests per minute per user/IP
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.sellerId || ipKeyGenerator(req.ip),
    message: { errors: [{ message: 'Rate limit exceeded. Slow down.' }] },
});

// 3. Higher threshold for carrier webhooks (carriers burst updates)
export const webhookLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
});