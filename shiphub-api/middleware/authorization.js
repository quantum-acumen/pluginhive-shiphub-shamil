// middleware/authorize.js
function deny(res, status, code, message) {
    return res.status(status).json({ error: { code, message } });
}

export function authorize(...allowedRoles) {
    return (req, res, next) => {
        const user = req.user;
        if (!user) return deny(res, 401, 'UNAUTHENTICATED', 'Authentication required');

        if (allowedRoles.length && !allowedRoles.includes(user.role)) {
            return deny(res, 403, 'FORBIDDEN', 'You do not have permission to perform this action');
        }

        if (user.role === 'SELLER') {
        const sellerId = Number(user.sub);
        if (!Number.isSafeInteger(sellerId) || sellerId < 1) {
            return deny(res, 403, 'FORBIDDEN', 'Invalid seller subject scope');
        }
            req.sellerId = String(sellerId);
        }

        if (user.role === 'ADMIN') {
        if (user.sub !== 'ADMIN') return deny(res, 403, 'FORBIDDEN', 'Invalid admin subject scope');
            req.sellerId = null;       
        }

        next();
    };
}