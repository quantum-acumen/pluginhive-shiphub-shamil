import express from 'express';
import shipmentRoutes from './shipment.route.js';

const app = express();

app.use(express.json());

// Shipment routes
app.use('/orders', shipmentRoutes);


export default app;