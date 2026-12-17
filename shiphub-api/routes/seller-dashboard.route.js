import { Router } from 'express';
import { getSellerItemSummary } from '../controllers/seller.controller.js'

const router = Router();

router.get('/orders', getSellerItemSummary);

export default router;
