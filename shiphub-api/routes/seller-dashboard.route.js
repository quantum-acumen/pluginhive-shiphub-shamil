import { Router } from 'express';
import { getSellerItemSummary, getSellerShipmentsList } from '../controllers/seller.controller.js'

const router = Router();

router.get('/orders', getSellerItemSummary);

// GET /dashboard/shipments?status=DELIVERED&carrier=SWIFT_POST&search=SP79&customer=ravi&product=mug&page=1&limit=20
router.get('/shipments', getSellerShipmentsList);

export default router;
