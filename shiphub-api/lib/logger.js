import { config } from '../config/config.js';
import { getCorrelationId } from './correlation-context.js';

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 };

const shouldLog = (level) => {
    const currentLevel = LEVELS[config.logLevel] ?? LEVELS.info;
    return LEVELS[level] >= currentLevel;
};

// Every line carries the request's correlation ID when one is in scope.
function prefix(level) {
    const id = getCorrelationId();
    return `[${level}] ${new Date().toISOString()}${id ? ` [cid=${id}]` : ''}:`;
}

export const logger = {
    debug: (...args) => {
        if (shouldLog('debug')) console.log(prefix('DEBUG'), ...args);
    },
    info: (...args) => {
        if (shouldLog('info')) console.log(prefix('INFO'), ...args);
    },
    warn: (...args) => {
        if (shouldLog('warn')) console.warn(prefix('WARN'), ...args);
    },
    error: (...args) => {
        if (shouldLog('error')) console.error(prefix('ERROR'), ...args);
    },
};
