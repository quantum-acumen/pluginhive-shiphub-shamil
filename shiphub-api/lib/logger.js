import { config } from '../config/config.js';

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 };

const shouldLog = (level) => {
    const currentLevel = LEVELS[config.logLevel] ?? LEVELS.info;
    return LEVELS[level] >= currentLevel
};

export const logger = {
    debug: (...args) => {
        if (shouldLog('debug')) {
            console.log(`[DEBUG] ${new Date().toISOString()}:`, ...args);
        }
    },
    info: (...args) => {
        if (shouldLog('info')) {
            console.log(`[INFO] ${new Date().toISOString()}:`, ...args);
        }
    },
    warn: (...args) => {
        if (shouldLog('warn')) {
            console.warn(`[WARN] ${new Date().toISOString()}:`, ...args);
        }
    },
    error: (...args) => {
        if (shouldLog('warn')) {
            console.error(`[ERROR] ${new Date().toISOString()}:`, ...args);
        }
    },
};
