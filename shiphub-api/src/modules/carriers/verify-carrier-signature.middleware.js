import {
    createHmac,
    timingSafeEqual,
} from 'node:crypto';

import { config } from '../../core/config/config.js';

// One secret per carrier: a leaked secret can only forge that carrier's webhooks.
const WEBHOOK_SECRETS = {
    MOCK_EXPRESS: config.mockExpressWebhookSecret,
    SWIFT_POST: config.swiftPostWebhookSecret,
};

export function verifyCarrierSignature(req, res, next) {
    try {
        // Mock Express sends `carrier`, Swift Post sends `carrier_code`.
        const carrierCode = String(
            req.body?.carrier ?? req.body?.carrier_code ?? ''
        ).toUpperCase();
        const secret = WEBHOOK_SECRETS[carrierCode];

        if (!secret) {
            return res.status(404).json({
                success: false,
                message: 'Unknown carrier',
            });
        }

        const timestamp = req.get('x-carrier-timestamp');
        const signature = req.get('x-carrier-signature');

        if (!timestamp || !signature || !req.rawBody) {
            return res.status(401).json({
                success: false,
                message: 'Missing webhook signature',
            });
        }

        const timestampNumber = Number(timestamp);

        if (!Number.isFinite(timestampNumber)) {
            return res.status(401).json({
                success: false,
                message: 'Invalid webhook timestamp',
            });
        }

        // Reject requests older than five minutes.
        const currentTimestamp = Math.floor(Date.now() / 1000);

        if (Math.abs(currentTimestamp - timestampNumber) > 300) {
            return res.status(401).json({
                success: false,
                message: 'Webhook timestamp expired',
            });
        }

        const expectedSignature = createHmac('sha256', secret)
            .update(`${timestamp}.`)
            .update(req.rawBody)
            .digest();

        const receivedHex = signature.replace(/^sha256=/, '');

        if (!/^[a-fA-F0-9]{64}$/.test(receivedHex)) {
            return res.status(401).json({
                success: false,
                message: 'Invalid webhook signature',
            });
        }

        const receivedSignature = Buffer.from(receivedHex, 'hex');

        if (
            receivedSignature.length !== expectedSignature.length ||
            !timingSafeEqual(receivedSignature, expectedSignature)
        ) {
            return res.status(401).json({
                success: false,
                message: 'Invalid webhook signature',
            });
        }

        req.carrierCode = carrierCode;

        next();
    } catch (error) {
        next(error);
    }
}