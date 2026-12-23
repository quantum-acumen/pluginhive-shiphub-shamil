
import crypto from 'node:crypto';

import {
  findAuthUserByEmail,
  createRefreshSession,
  rotateRefreshSession,
  revokeRefreshToken,
} from './auth.repository.js';

import { verifyPassword } from '../../core/security/password.js'
import { signJwt } from '../../core/security/jwt.js';
import { HttpError } from '../../core/errors/http-error.js';
import { hashRefreshToken } from '../../core/security/hash.js';
import { config } from '../../core/config/config.js';

// Login
export async function login({ email, password }) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await findAuthUserByEmail(normalizedEmail);

    if (!user) {
        throw new HttpError(401, 'Invalid email or password');
    }

    const passwordMatches = await verifyPassword(
        password,
        user.passwordHash,
    );

    if (!passwordMatches) {
        throw new HttpError(401, 'Invalid email or password');
    }

    // Ensure the account has the expected profile
    if (
        (user.role === 'ADMIN' && !user.adminId) ||
        (user.role === 'SELLER' && !user.sellerId)
    ) {
        throw new HttpError(403, 'User profile is not configured');
    }

    const refreshToken = crypto.randomBytes(64).toString('hex');
    const tokenHash = hashRefreshToken(refreshToken);
    const familyId = crypto.randomUUID();

    const expiresAt = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000,
    );

    await createRefreshSession({
        familyId,
        userId: user.userId,
        tokenHash,
        expiresAt,
    });

    const jwtSecret = config.jwtSecret;

    const accessToken = signJwt({
        sub: user.role === 'SELLER' ? String(user.sellerId) : 'ADMIN',
        role: user.role,
        userId:user.userId
    }, jwtSecret);

    return {
        user: sanitizeUser(user),
        accessToken,
        refreshToken,
    };
}


// Refresh access token
export async function refreshAccessToken(refreshToken) {
    if (!refreshToken) {
        throw new HttpError(401, 'Refresh token is required');
    }

    const oldTokenHash = hashRefreshToken(refreshToken);

    const newRefreshToken = crypto.randomBytes(64).toString('hex');
    const newTokenHash = hashRefreshToken(newRefreshToken);

    const expiresAt = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000,
    );

    const result = await rotateRefreshSession({
        oldTokenHash,
        newTokenHash,
        expiresAt,
    });

    if (result.kind === 'invalid') {
        throw new HttpError(401, 'Invalid or expired refresh token');
    }

    if (result.kind === 'reuse') {
        throw new HttpError(401, 'Refresh token reuse detected. Please log in again.');
    }

    const jwtSecret = config.jwtSecret;
    const user = result?.user;

    const accessToken = signJwt({
        sub: user?.role === 'SELLER' ? String(user.sellerId) : 'ADMIN',
        role: user?.role,
        userId: user?.userId
    }, jwtSecret);

    return {
        user: sanitizeUser(result.user),
        accessToken,
        refreshToken: newRefreshToken,
    };
}


// Logout
export async function logout(refreshToken) {
    if (!refreshToken) return;

    const tokenHash = hashRefreshToken(refreshToken);

    await revokeRefreshToken(tokenHash);
}

// Never return password hash or internal authentication data
function sanitizeUser(user) {
    const {
        passwordHash: _passwordHash,
        isActive: _isActive,
        ...safeUser
    } = user;

    return safeUser;
}
