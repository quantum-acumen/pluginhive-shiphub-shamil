import {logger } from '../lib/logger.js';

export const requestLogger = (req, res, next) => {  
    res.on('finish', () => {
        const logData = `${req.method} ${req.originalUrl} ${res.statusCode}`;

        if (res.statusCode >= 500) {
            logger.error(logData);
        } else if (res.statusCode >= 400) {
            logger.warn(logData);
        } else {
            logger.info(logData);
        }
    });

  next();
};