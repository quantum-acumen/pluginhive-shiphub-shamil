import { config } from '../../core/config/config.js';
import { verifyJwt } from '../../core/security/jwt.js';
import { findAuthUserById } from './auth.repository.js'

export async function authenticate(req, res, next) {
    try {
        const SECRET = config.jwtSecret;

        const authorization = req.headers.authorization;

        if (!authorization?.startsWith('Bearer ')) {
            req.user = null;
            return next();
        }

        const token = authorization.slice(7);
        const payload = verifyJwt(token, SECRET);

        const user = await findAuthUserById(Number(payload.userId));

        if (!user || !user.isActive) {
            req.user = null;
            return next();
        } 

        req.user = {...user, sub: payload.sub };        

        next();
    } catch (error) {
        next(error);
    }
}