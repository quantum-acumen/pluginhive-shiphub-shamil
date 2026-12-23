
import {
    login,
    refreshAccessToken,
    logout,
} from './auth.service.js';

import {
    setRefreshCookie,
    clearRefreshCookie,
    readCookie,
    REFRESH_COOKIE,
} from '../../core/http/cookie.js';
import { HttpError } from '../../core/errors/http-error.js';
import { logger } from '../../core/observability/logger.js';
import { decryptPassword } from '../../core/security/password.js';
import { getPublicKey as publicKeyHelper } from '../../core/security/password.js';
import { config } from '../../core/config/config.js';

const REFRESH_TOKEN_MAX_AGE = 7 * 24 * 60 * 60;

const cookieOptions = {
    secure: process.env.NODE_ENV === 'production',
};

// POST /auth/login
export async function loginController(req, res, next) {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: 'Email and password are required',
            });
        }

        let decryptedPassword = decryptPassword(req.body.password, config.authPrivateKey);

        const result = await login({ email, password: decryptedPassword });
        
        setRefreshCookie(
            res,
            result.refreshToken,
            REFRESH_TOKEN_MAX_AGE,
            cookieOptions,
        );

        return res.status(200).json({
            success: true,
            message: 'Login successful',
            data: {
                user: result.user,
                accessToken: result.accessToken,
            },
        });
    } catch (error) {
        logger.debug(error)
        next(error);
    }
}


// POST /auth/refresh
export async function refreshController(req, res, next) {
    try {
        const refreshToken = readCookie(req, REFRESH_COOKIE);

        if (!refreshToken) {
            return res.status(401).json({
                success: false,
                message: 'Refresh token is missing',
            });
        }

        const result = await refreshAccessToken(refreshToken);

        setRefreshCookie(
            res,
            result.refreshToken,
            REFRESH_TOKEN_MAX_AGE,
            cookieOptions,
        );

        return res.status(200).json({
            success: true,
            message: 'Token refreshed',
            data: {
                user: result.user,
                accessToken: result.accessToken,
            },
        });
    } catch (error) {
        next(error);
    }
}


// POST /auth/logout
export async function logoutController(req, res, next) {
    try {
        const refreshToken = readCookie(req, REFRESH_COOKIE);

        if (refreshToken) {
            await logout(refreshToken);
        }

        clearRefreshCookie(res, cookieOptions);

        return res.status(200).json({
            success: true,
            message: 'Logged out successfully',
        });
    } catch (error) {
        next(error);
    }
}

// GET /auth/me
export async function getCurrentUser(req, res, next) {
    try {
        const user = req.user;

        if (!user) {
            throw new HttpError(401, "Unauthenticated")
        }

        return res.status(200).json({
            success: true,
            message: 'Token refreshed',
            data: {
                user: {
                    userId: user.userId,
                    email: user.email,
                    role: user.role,
                    sellerId: user.sellerId ?? null,
                    sellerName: user.sellerName ?? null,
                    adminId: user.adminId ?? null,
                }
            },
        });

    } catch (error) {
        next(error);
    }
}

export async function getPublicKey(req, res, next) {
    try {
       const publicKey = publicKeyHelper(config.authPrivateKey)
        return res.status(200).json({ 
            publicKey
        });

    } catch (error) {
       logger.debug(error)
        next(error);
    }
}
