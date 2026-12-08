import { Router } from 'express';

import { verifyCarrierSignature } from '../middleware/verify-carrier-signature.js';
import {
    receiveCarrierWebhook,
} from '../controllers/carrier-webhook.controller.js';

const router = Router();

router.post(
    '/carriers/:carrierCode',
    verifyCarrierSignature,
    receiveCarrierWebhook
);

export default router;