import express from 'express';
import { correlationId } from './middleware/correlation-id.js';
import { requestLogger } from './middleware/request-logging.js';
import { createErrorHandler } from './middleware/error-handler.js';
import routes from './routes/index.js';
import internalRoutes from './routes/internal.route.js';
import { createHandler } from 'graphql-http/lib/use/express';
import depthLimit from 'graphql-depth-limit';
import { createContext } from './graphql/context.js';
import { buildedSchema } from './graphql/index.js';
import { securityHeaders } from './security/web-security.js';
import { notFoundHandler } from './middleware/notFound.js';
import { authenticate } from './middleware/authenticate.js';
import { authLimiter, graphqlLimiter, webhookLimiter } from './security/rate-limit.js';
import { logger } from './lib/logger.js';
import { captureRoute, metricsHandler, recordGraphqlOperation } from './lib/metrics.js';
import { getOperationAST } from 'graphql';
import { mountHealth } from './lib/health.js';
import { apiHealth } from './services/health.service.js';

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

    // API routes
    app.use('/', routes);

    // Error handling
    app.use(notFoundHandler);
    app.use(createErrorHandler({
        isProduction: process.env.NODE_ENV === 'production',
        logger,
    }));

    return app;
}
