import express from 'express';
import shipmentRoutes from './shipment.route.js';
import authRouter from './auth.route.js';
import carrierHookRouter from './carrier-webhook.route.js'

const app = express();

app.use(express.json());

app.use('/orders', shipmentRoutes);
app.use('/auth', authRouter);
app.use('/webhooks', carrierHookRouter);


export default app;