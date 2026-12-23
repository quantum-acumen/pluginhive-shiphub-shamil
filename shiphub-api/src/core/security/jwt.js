import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../errors/http-error.js'

const ISSUER = 'shiphub';
const AUDIENCE = 'shiphub-api';
const ALGORITHM = 'HS256';

const ROLES = ['ADMIN', 'SELLER']

function encode(value) {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decode(part) {
    try {
        return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    } catch {
        throw new HttpError(401, 'Invalid token', 'token is not a valid JWT');
    }
}

function signature(input, secret) {
    return createHmac('sha256', secret).update(input).digest();
}

export function signJwt({ sub, role, userId }, secret, { now = Date.now(), ttlSeconds = 90 } = {}) {

    if (!sub || !ROLES.includes(role) || !Number.isSafeInteger(Number(userId)) || Number(userId) < 1) {
        throw new TypeError('JWT requires a subject, supported role and positive user ID');
    }

    if ((role === 'SELLER' && !/^[1-9]\d*$/.test(String(sub))) || (role === 'ADMIN' && sub !== 'ADMIN')) {
        throw new TypeError('JWT subject does not match the role');
    }

    const issuedAt = Math.floor(now / 1000);
    const header = encode({ alg: ALGORITHM, typ: 'JWT' });
    const payload = encode({
        sub: String(sub), role, userId: Number(userId),
        iss: ISSUER, aud: AUDIENCE, iat: issuedAt, exp: issuedAt + ttlSeconds,
    });

    const input = `${header}.${payload}`;
    return `${input}.${signature(input, secret).toString('base64url')}`;
}

export function verifyJwt(token, secret, { now = Date.now() } = {}) {
    if (typeof token !== 'string') throw new HttpError(401, 'Unauthorized', 'missing bearer token');
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((part) => !part)) {
        throw new HttpError(401, 'Invalid token token is not a JWT');
    }

    const header = decode(parts[0]);
    const payload = decode(parts[1]);

    if (header.alg !== ALGORITHM || header.typ !== 'JWT') {
        throw new HttpError(401, 'Invalid token, algorithm is not accepted');
    }

    const expected = signature(`${parts[0]}.${parts[1]}`, secret);
    let received;

    try { received = Buffer.from(parts[2], 'base64url'); } catch {
        throw new HttpError(401, 'Invalid token signature does not match');
    }
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        throw new HttpError(401, 'Invalid token signature does not match');
    }

    const nowSeconds = Math.floor(now / 1000);
    if (!Number.isInteger(payload.exp) || payload.exp <= nowSeconds) {
        throw new HttpError(401, 'Token expired access token has expired');
    }
    if (!Number.isInteger(payload.iat) || payload.iat > nowSeconds + 30) {
        throw new HttpError(401, 'Invalid token invalid issued-at claim');
    }

    if (payload.iss !== ISSUER) throw new HttpError(401, 'Invalid token', 'wrong issuer');
    if (payload.aud !== AUDIENCE) throw new HttpError(401, 'Invalid token', 'wrong audience');
    if (!payload.sub || !ROLES.includes(payload.role)
        || !Number.isSafeInteger(payload.userId) || payload.userId < 1
        || (payload.role === 'SELLER' && (!/^[1-9]\d*$/.test(payload.sub) || !Number.isSafeInteger(Number(payload.sub))))
        || (payload.role === 'ADMIN' && payload.sub !== 'ADMIN')) {
        throw new HttpError(401, 'Invalid token', 'required identity claims are missing or inconsistent');
    }

    return { 
        id: payload.sub, 
        sub: payload.sub,
        sellerId: payload.role === 'SELLER' ? Number(payload.sub) : null, 
        role: payload.role, 
        userId: payload.userId
    };
}