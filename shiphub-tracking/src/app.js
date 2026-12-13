import express from 'express';
import trackingRoutes from './modules/tracking/tracking.routes.js';
import { postgresPool as pool } from './config/postgres.js';
import { errorHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { requestLogger } from './middleware/request-logging.js';

const app = express();

app.disable('x-powered-by');
app.use(requestId);
app.use(requestLogger);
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

app.use('/internal/v1', trackingRoutes);
app.use(errorHandler);

export default app;
