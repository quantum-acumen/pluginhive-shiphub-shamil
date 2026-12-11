import { logger } from '../lib/logger.js';
import { handleCarrierWebhook } from '../services/carrier-webhook.service.js';

export async function receiveCarrierWebhook(req, res, next) {
    try {
        const result = await handleCarrierWebhook({
            carrierCode: req.carrierCode,
            payload: req.body,
        });

        return res.status(200).json({   
            success: true,
            message: result.duplicate
                ? 'Webhook already processed'
                : 'Webhook processed',
            data: result,
        });
    } catch (error) {
        logger.debug(error)
        next(error);
    }
}