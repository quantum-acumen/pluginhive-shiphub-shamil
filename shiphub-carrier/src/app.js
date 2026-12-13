import express from "express";

import mockExpressRoutes from "./modules/mock-express/routes.js";
import swiftPostRoutes from "./modules/swift-post/routes.js";

import { errorHandler } from "./middlewares/error-middleware.js";
import { failureInjection } from "./middlewares/failure-injection.js";
import { logger } from "./shared/logger.js";


const app = express();

app.disable("x-powered-by");

app.use(express.json({
    limit: "100kb"
}));

(req, res, next) => {  
    res.on('finish', () => {
            const logData = `${req.method} ${req.originalUrl} ${res.statusCode}`;

            if (res.statusCode >= 500) {
            logger.error(`[ERROR] ${logData}`);
            } else if (res.statusCode >= 400) {
            logger.warn(`[WARN] ${logData}`);
            } else {
            logger.info(`[INFO] ${logData}`);
            }
    });

  next();
};


app.get("/", (req, res) => {
    res.json({
        success: true,
        service: "Mock Carrier Simulator"
    });
});

app.get("/health", (req, res) => {
    res.json({
        success: true,
        status: "healthy"
    });
});

// Off unless CARRIER_FAIL_RATE is set; used to test retries and the breaker.
app.use(failureInjection());

app.use("/mock-express", mockExpressRoutes);

app.use("/swift-post", swiftPostRoutes);

app.use((req, res) => {
    res.status(404).json({
        error: {
            code: "ROUTE_NOT_FOUND",
            message: "Endpoint does not exist"
        }
    });
});

app.use(errorHandler);

export default app;