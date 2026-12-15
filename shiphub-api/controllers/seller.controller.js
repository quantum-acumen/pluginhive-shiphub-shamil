
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { summaryForSeller } from '../models/read-models/itemStatusView.queries.js';

// GET SELLER ITEM SUMMARY
export async function getSellerItemSummary(req, res, next) {
    try {

        const sellerId = req.user?.sellerId;

        if(!sellerId) {
            throw new HttpError(401, "Unable to track authenitcated seller");
        }
      
        const sellerItemSummary = await summaryForSeller(sellerId)

        return res.status(200).json({
            success: true,
            message: 'Seller item fetched succesfully',
            data: sellerItemSummary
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

// POST /auth/refresh
export async function getCurrentUser(req, res, next) {
    try {
        const user = req.user;

        if (!user) {
            throw new HttpError(401,"Unauthenicated")
        }

        return res.status(200).json({
            success: true,
            message: 'Token refreshed',
            data: {
                user: {
                    userId: user.userId,
                    email: user.email,
                    role: user.role,
                    sellerId: user.sellerId | null,
                    sellerName: user.sellerName | null,
                    adminId: user.adminId | null,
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
