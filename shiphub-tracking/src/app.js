import express from 'express';
import trackingRoutes from './modules/tracking/tracking.routes.js';
import { errorHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { requestLogger } from './middleware/request-logging.js';
import { captureRoute, metricsHandler } from './lib/metrics.js';
import { requireInternalKey } from './middleware/internal-auth.js';
import { mountHealth } from './lib/health.js';
import { trackingHealth } from './lib/health-checks.js';

const app = express();

app.disable('x-powered-by');

// Scraped by Prometheus every few seconds: mounted before the request
// logger so scrapes are neither logged nor counted.
app.get('/metrics', metricsHandler);

app.use(requestId);
app.use(requestLogger);
app.use(captureRoute);
app.use(express.json({ limit: '100kb' }));

// /health/live, /health/ready and /health (= ready): 503 when Postgres or
// SQS is down. See docs/architecture/health.md.
mountHealth(app, trackingHealth);

app.use('/internal/v1', requireInternalKey, trackingRoutes);
app.use(errorHandler);

export default app;
