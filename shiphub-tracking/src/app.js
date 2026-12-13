import express from 'express';
import trackingRoutes from './modules/tracking/tracking.routes.js';
import { postgresPool as pool } from './config/postgres.js';
import { errorHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { requireInternalKey } from './middleware/internal-auth.js';
import { logger } from './lib/logger.js';

const app = express();

app.disable('x-powered-by');
app.use(requestId);
app.use((req, res, next) => {
    res.on('finish', () => logger.info(`${req.method} ${req.originalUrl} ${res.statusCode}`));
    next();
});
app.use(express.json({ limit: '100kb' }));

app.get('/health', async (_req, res) => {
    try {
        await pool.query('SELECT 1');
        res.status(200).json({
            success: true,
            service: 'shiphub-tracking',
            database: 'connected',
        });
    } catch {
        res.status(503).json({
            success: false,
            service: 'shiphub-tracking',
            database: 'unavailable',
        });
    }
});

app.use('/internal/v1', requireInternalKey, trackingRoutes);
app.use(errorHandler);

export default app;
