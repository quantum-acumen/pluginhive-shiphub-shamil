import { Router } from 'express';
import { getSellerShipmentsList, searchSellerOrders } from '../controllers/seller.controller.js'

const router = Router();

// GET /dashboard/shipments?status=DELIVERED&carrier=SWIFT_POST&search=SP79&customer=ravi&product=mug&page=1&limit=20
router.get('/shipments', getSellerShipmentsList);

// GET /search/orders?search=alce&status=DELIVERED&carrier=SWIFT_POST&trackingNumber=SP7&from=2026-12-01&to=2026-12-17&page=1&limit=20
// Same service as the GraphQL sellerItems query.
router.get('/orders', searchSellerOrders);

export default router;
