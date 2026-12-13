import { Router } from 'express';
import { requireInternalKey } from '../middleware/internal-auth.js';
import { handleItemUpdatedEvent } from '../controllers/internal-controller.js'
import { carrierRatesChanged } from '../services/carrier-admin.service.js';

const router = Router();

// Protect all /internal/* routes with the shared service secret
router.use(requireInternalKey);

router.post('/events/item-updated', handleItemUpdatedEvent);

// Called when a carrier's rate card changes (deploy of new rates, contract
// change). Clears rates:v1:<carrier>:* so the next quote is fetched fresh.
router.post('/carriers/:carrierCode/rates-changed', async (req, res, next) => {
    try {
        res.json({ success: true, data: await carrierRatesChanged({ carrierCode: req.params.carrierCode }) });
    } catch (error) {
        next(error);
    }
});

export default router;
