import express from 'express';
import shipmentRoutes from './shipment.route.js';
import authRouter from './auth.route.js';

const app = express();

app.use(express.json());

// Shipment routes
app.use('/orders', shipmentRoutes);
app.use('/auth', authRouter);


export default app;