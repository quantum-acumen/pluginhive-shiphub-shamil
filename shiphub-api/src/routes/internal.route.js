import { Router } from 'express';
import { requireInternalKey } from '../core/middleware/internal-auth.js';
import { handleItemUpdatedEvent } from '../modules/orders/index.js';
import { carrierAdminRouter } from '../modules/carriers/index.js';

const router = Router();

// Protect all /internal/* routes with the shared service secret
router.use(requireInternalKey);

router.post('/events/item-updated', handleItemUpdatedEvent);
router.use(carrierAdminRouter);

export default router;
