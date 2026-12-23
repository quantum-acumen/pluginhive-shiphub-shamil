import { Router } from 'express';
import { getSellerItemSummary, getSellerShipmentsList, searchSellerOrders } from './seller.controller.js';

// Both routers are mounted behind authenticate + authorize('SELLER') in
// app.js. The web app calls exactly these three URLs.

// /dashboard
export const sellerDashboardRouter = Router();

// GET /dashboard/orders: item counts per status for the seller (order_status_view)
sellerDashboardRouter.get('/orders', getSellerItemSummary);

// /search
export const sellerSearchRouter = Router();

// GET /search/shipments?status=DELIVERED&carrier=SWIFT_POST&search=SP79&customer=ravi&product=mug&page=1&limit=20
sellerSearchRouter.get('/shipments', getSellerShipmentsList);

// GET /search/orders?search=alce&status=DELIVERED&carrier=SWIFT_POST&trackingNumber=SP7&from=2026-12-01&to=2026-12-17&page=1&limit=20
// Same service as the GraphQL sellerItems query.
sellerSearchRouter.get('/orders', searchSellerOrders);
