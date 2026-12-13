import { Router } from 'express';
import { getTrackingHistoryController } from './tracking.controller.js';

const router = Router();

router.get('/shipments/:shipmentId/tracking', getTrackingHistoryController);

export default router;
