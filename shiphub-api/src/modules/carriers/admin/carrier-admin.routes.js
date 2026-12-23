import { Router } from 'express';
import { carrierRatesChanged } from './carrier-admin.service.js';

// Mounted under /internal, behind the internal service key (routes/internal.route.js).
const carrierAdminRouter = Router();

// Called when a carrier's rate card changes (deploy of new rates, contract
// change). Clears rates:v1:<carrier>:* so the next quote is fetched fresh.
carrierAdminRouter.post('/carriers/:carrierCode/rates-changed', async (req, res, next) => {
    try {
        res.json({ success: true, data: await carrierRatesChanged({ carrierCode: req.params.carrierCode }) });
    } catch (error) {
        next(error);
    }
});

export default carrierAdminRouter;
