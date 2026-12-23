
import { Server } from 'socket.io';
import { config } from './config.js';
import { logger } from '../observability/logger.js';

let io;

// authenticateSocket and registerSocketHandlers come from the feature modules;
// server.js passes them in so core/ does not depend on any module.
export function initSocket(httpServer, { authenticateSocket, registerSocketHandlers }) {
  io = new Server(httpServer, {
    cors: {
      origin: config.webOrigin || 'http://localhost:5173',
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  logger.info('[Socket] Socket.IO initialized');

    io.engine.on('connection', (engineSocket) => {
    logger.info('[Socket] Engine connected:', engineSocket.id);

    engineSocket.on('packet', (packet) => {
        logger.debug('[Socket] Engine packet:', {
            id: engineSocket.id,
            type: packet.type,
            data: packet.data,
        });
    });

    engineSocket.on('close', (reason) => {
        logger.debug('[Socket] Engine closed:', {
            id: engineSocket.id,
            reason,
        });
    });
});

    io.use((socket, next) => {
    logger.info('[Socket] Authentication started');

    authenticateSocket(socket, (err) => {
        if (err) {
            logger.error('[Socket] Authentication failed:', err.message);
            return next(err);
        }

        logger.info('[Socket] Authentication passed');
        next();
    });
    });

    io.engine.on('connection_error', (err) => {
    logger.error('[Socket] Engine connection error:', {
        code: err.code,
        message: err.message,
        context: err.context,
    });
    });

  io.on('connection', (socket) => {
    logger.debug('[Socket] Namespace connected:', socket.id);
    logger.debug('[Socket] User:', socket.user);

    registerSocketHandlers(io, socket);

    socket.on('disconnect', (reason) => {
      logger.info('[Socket] Disconnected:', reason);
    });
  });

  return io;
}

export function getIO() {
  if (!io) {
    throw new Error(
      'Socket.IO has not been initialized. Call initSocket first.'
    );
  }

  return io;
}
