import { Router } from 'express';

import { verifyCarrierSignature } from '../../carriers/index.js';
import {
    receiveCarrierWebhook,
} from './carrier-webhook.controller.js';

const router = Router();

router.post(
    '/carriers',
    verifyCarrierSignature,
    receiveCarrierWebhook
);

export default router;