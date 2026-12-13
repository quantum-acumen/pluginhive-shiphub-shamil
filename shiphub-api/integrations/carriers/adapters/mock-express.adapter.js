import { config } from '../../../config/config.js';
import { carrierRequest } from '../http.js';
import { CarrierError } from '../error.js';
import { mapCarrierStatus } from '../../../utils/map-carrier-status.js';

const CODE = 'MOCK_EXPRESS';

function malformed(message) {
    return new CarrierError(CODE, 'bad_response', message);
}

export const mockExpress = {
    code: CODE,
    name: 'Mock Express',

    async getRates(shipment) {

        const body = await carrierRequest(
            CODE,
            `${config.mockExpressUrl}/rates`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${config.mockExpressApiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from_pincode: shipment.fromPincode,
                    to_pincode: shipment.toPincode,
                    weight_grams: Math.round(shipment.weightKg * 1000),
                }),
            },
            config.carrierTimeoutMs
        );

        // Normalize the actual Mock Express response here.
        if (!Array.isArray(body?.quotes)) {
            throw malformed('Response is missing quotes');
        }

        return body.quotes.map((quote) => {
            if (
                typeof quote.service_code !== 'string' ||
                !Number.isSafeInteger(quote.amount_paise) ||
                !Number.isInteger(quote.estimated_days)
            ) {
                throw malformed('Invalid rate quote');
            }

            return {
                carrier: CODE,
                carrierName: 'Mock Express',
                service: quote.service_code,
                serviceName: quote.service_name,
                pricePaise: quote.amount_paise,
                minDays: quote.estimated_days,
                maxDays: quote.estimated_days,
            };
        });
    },

    async createLabel(shipment) {
        const body = await carrierRequest(
            CODE,
            `${config.mockExpressUrl}/shipments`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${config.mockExpressApiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    order_reference: shipment.reference,
                    pickup_pincode: shipment.fromPincode,
                    delivery_pincode: shipment.toPincode,
                    parcel: {
                        weight: Math.round(shipment.weightKg * 1000),
                    },
                    service: shipment.service,
                }),
            },
            config.carrierTimeoutMs
        );

        const trackingNumber = body?.shipment?.tracking_number || body?.tracking_number

        // Adjust these fields to the actual booking response.
        if (typeof trackingNumber !== 'string') {
            throw malformed('Booking response is missing tracking number');
        }

        const carrierStatus = body?.shipment?.status ?? body?.status;

        return {
            carrier: CODE,
            trackingNumber: trackingNumber,
            carrierStatus: typeof carrierStatus === 'string'
                ? mapCarrierStatus(CODE, carrierStatus)
                : 'LABEL_CREATED',
            rawResponse: body.shipment || body,
        };
    },

    /**
     * Carrier response: { success, tracking_number, shipment_status,
     * tracking_history: [{ status, previous_status, description, timestamp }] }
     * Returns { carrierStatus, events, estimatedDeliveryAt, rawResponse }.
     */
    async getTracking(trackingNumber) {
        const body = await carrierRequest(
            CODE,
            `${config.mockExpressUrl}/shipments/${encodeURIComponent(trackingNumber)}`,
            {
                headers: {
                    Authorization: `Bearer ${config.mockExpressApiKey}`,
                },
            },
            config.carrierTimeoutMs
        );

        if (
            typeof body?.shipment_status !== 'string' ||
            !Array.isArray(body?.tracking_history)
        ) {
            throw malformed('Tracking response is missing status or history');
        }

        return {
            carrierStatus: mapCarrierStatus(CODE, body.shipment_status),
            events: body.tracking_history.map((entry) => ({
                status: mapCarrierStatus(CODE, entry.status),
                description: entry.description ?? null,
                location: null,
                occurredAt: new Date(entry.timestamp).toISOString(),
            })),
            estimatedDeliveryAt: null,
            rawResponse: body,
        };
    },
};
