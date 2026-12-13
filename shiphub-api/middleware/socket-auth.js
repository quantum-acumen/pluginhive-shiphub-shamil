import { config } from '../config/config.js';
import { verifyJwt } from '../lib/jwt.js';
import { findAuthUserById } from '../repositories/auth.respository.js';

export async function authenticateSocket(socket, next) {
  try {
    const authHeader = socket.handshake.headers?.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : null;

    const token = socket.handshake.auth?.token || bearerToken;

    if (!token) {
      return next(new Error('Unauthorized: missing token'));
    }

    const payload = verifyJwt(token, config.jwtSecret);
    const user = await findAuthUserById(Number(payload.userId));

    if (!user || !user.isActive) {
      return next(new Error('Unauthorized: inactive or unknown user'));
    }

    socket.user = { ...user, sub: payload.sub };

    next();
  } catch (err) {
    next(new Error(`Unauthorized: ${err.message}`));
  }
}
