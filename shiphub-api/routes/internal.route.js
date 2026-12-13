import { Router } from 'express';
import { requireInternalKey } from '../middleware/internal-auth.js';
import { handleItemUpdatedEvent } from '../controllers/internal-controller.js'

const router = Router();

// Protect all /internal/* routes with the shared service secret
router.use(requireInternalKey);

router.post('/events/item-updated', handleItemUpdatedEvent);

export default router;
