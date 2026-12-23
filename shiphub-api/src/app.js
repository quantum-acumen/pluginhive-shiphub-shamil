import express from 'express';
import { correlationId } from './core/middleware/correlation-id.js';
import { requestLogger } from './core/middleware/request-logging.js';
import { createErrorHandler } from './core/middleware/error-handler.js';
import internalRoutes from './routes/internal.route.js';
import { createHandler } from 'graphql-http/lib/use/express';
import depthLimit from 'graphql-depth-limit';
import { createContext } from './graphql/context.js';
import { buildedSchema } from './graphql/index.js';
import { securityHeaders } from './core/security/web-security.js';
import { notFoundHandler } from './core/middleware/notFound.js';
import { authRouter, authenticate } from './modules/auth/index.js';
import { carrierWebhookRouter } from './modules/shipments/index.js';
import { sellerDashboardRouter, sellerSearchRouter } from './modules/sellers/index.js';
import { authorize } from './core/middleware/authorization.js';
import { authLimiter, graphqlLimiter, webhookLimiter } from './core/security/rate-limit.js';
import { logger } from './core/observability/logger.js';
import { captureRoute, metricsHandler, recordGraphqlOperation } from './core/observability/metrics.js';
import { getOperationAST } from 'graphql';
import { mountHealth } from './core/observability/health.js';
import { apiHealth } from './modules/health/index.js';

export function createApp() {
    const app = express();
    
    app.set('trust proxy', 1);
    app.disable('x-powered-by');

    app.use(securityHeaders);

    // Scraped by Prometheus every few seconds: mounted before the request
    // logger and rate limiters so scrapes are neither logged nor counted.
    app.get('/metrics', metricsHandler);

    app.use(correlationId);
    app.use(requestLogger);
    app.use(captureRoute);

    app.use('/auth', authLimiter);
    app.use('/webhooks', webhookLimiter);
    app.use('/graphql', authenticate, graphqlLimiter);

    app.use(express.json({
        limit: '100kb',
        verify(req, _res, buffer) { req.rawBody = Buffer.from(buffer); },
    }));

    app.use('/internal', internalRoutes);

    // /health/live, /health/ready and /health (= ready): 503 when Postgres,
    // Mongo or SQS is down. See docs/architecture/health.md.
    mountHealth(app, apiHealth);

    app.get('/', (req, res) => {
        res.json({ success: true, message: 'ShipHub API is running' });
    });

    app.all('/graphql', 
        createHandler({
            schema: buildedSchema,
            context: createContext,
            validationRules: [depthLimit(5)],
            onOperation(_req, args, result) {
                const operation = getOperationAST(args.document, args.operationName);
                recordGraphqlOperation(operation?.operation, Boolean(result?.errors?.length));
            },
        })
    );

    // REST routes
    app.use('/auth', authRouter);
    app.use('/webhooks', carrierWebhookRouter);
    app.use('/dashboard', authenticate, authorize('SELLER'), sellerDashboardRouter);
    // Seller search endpoints (shipments and order items), required by the project brief.
    app.use('/search', authenticate, authorize('SELLER'), sellerSearchRouter);

    // Error handling
    app.use(notFoundHandler);
    app.use(createErrorHandler({
        isProduction: process.env.NODE_ENV === 'production',
        logger,
    }));

    return app;
}
