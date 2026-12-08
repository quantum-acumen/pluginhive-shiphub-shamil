import { config } from '../../../config/config.js';
import { carrierRequest } from '../http.js';
import { CarrierError } from '../error.js';

const CODE = 'MOCK_EXPRESS';

function malformed(message) {
    return new CarrierError(CODE, 'bad_response', message);
}

export const mockExpress = {
    code: CODE,
    name: 'Mock Express',

    async getRates(shipment) {

        console.log("her inside api/inste/ carrier/adptr/mock-exp",config.mockExpressApiKey)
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

        return {
            carrier: CODE,
            trackingNumber: trackingNumber,
            rawResponse: body.shipment || body,
        };
    },

    async getTracking(trackingNumber) {
        return carrierRequest(
            CODE,
            `${config.mockExpressUrl}/shipments/${encodeURIComponent(trackingNumber)}`,
            {
                headers: {
                    Authorization: `Bearer ${config.mockExpressApiKey}`,
                },
            },
            config.carrierTimeoutMs
        );
    },
};