import { config } from '../../../config/config.js';
import { carrierRequest } from '../http.js';
import { CarrierError } from '../error.js';

const CODE = 'SWIFT_POST';

function malformed(message) {
    return new CarrierError(CODE, 'bad_response', message);
}

export const swiftPost = {
    code: CODE,
    name: 'Swift Post',

    async getRates(shipment) {
        const body = await carrierRequest(
            CODE,
            `${config.swiftPostUrl}/availability`,
            {
                method: 'POST',
                headers: {
                    'x-swift-api-key': config.swiftPostApiKey,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    origin: {
                        postal_code: shipment.fromPincode,
                    },
                    destination: {
                        postal_code: shipment.toPincode,
                    },
                    package_details: {
                        weight_in_grams: Math.round(shipment.weightKg * 1000),
                    },
                }),
            },
            config.carrierTimeoutMs
        );

        // Normalize actual Swift Post response here.
        if (!Array.isArray(body?.data?.available_options)) {
            throw malformed('Response is missing rate options');
        }

        return body.data.options.map((available_options) => ({
            carrier: CODE,
            carrierName: 'Swift Post',
            rawResponse: available_options,
        }));
    },

    async createLabel(shipment) {
        const body = await carrierRequest(
            CODE,
            `${config.swiftPostUrl}/book`,
            {
                method: 'POST',
                headers: {
                    'x-swift-api-key': config.swiftPostApiKey,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    reference_id: shipment.reference,
                    origin: {
                        postal_code: shipment.fromPincode,
                    },
                    destination: {
                        postal_code: shipment.toPincode,
                    },
                    package_details: {
                        weight_in_grams: Math.round(shipment.weightKg * 1000),
                    },
                    shipping_method: shipment.service,
                }),
            },
            config.carrierTimeoutMs
        );

        if (typeof body?.consignment_number !== 'string') {
            throw malformed('Booking response is missing consignment number');
        }
        
        return {
            carrier: CODE,
            trackingNumber: body.consignment_number,
            rawResponse: body,
        };
    },

    async getTracking(trackingNumber) {
        return carrierRequest(
            CODE,
            `${config.swiftPostUrl}/track/${encodeURIComponent(trackingNumber)}`,
            {
                headers: {
                    'x-swift-api-key': config.swiftPostApiKey,
                },
            },
            config.carrierTimeoutMs
        );
    },
};