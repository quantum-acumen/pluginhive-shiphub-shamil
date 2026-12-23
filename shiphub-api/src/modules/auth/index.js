// Public API of the auth module. Other code imports auth only from here.
export { default as authRouter } from './auth.routes.js';
export { authenticate } from './authenticate.middleware.js';
export { authenticateSocket } from './socket-auth.middleware.js';
