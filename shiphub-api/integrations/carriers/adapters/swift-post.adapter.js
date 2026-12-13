import { config } from '../../../config/config.js';
import { carrierRequest } from '../http.js';
import { CarrierError } from '../error.js';
import { mapCarrierStatus } from '../../../utils/map-carrier-status.js';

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

        // Carrier response: { request_reference, available_options: [
        //   { method, estimated_transit_days, shipping_charge: { value, currency } } ] }
        if (!Array.isArray(body?.available_options)) {
            throw malformed('Response is missing rate options');
        }

        return body.available_options.map((option) => {
            if (
                typeof option.method !== 'string' ||
                !Number.isSafeInteger(option.shipping_charge?.value) ||
                !Number.isInteger(option.estimated_transit_days)
            ) {
                throw malformed('Invalid rate option');
            }

            return {
                carrier: CODE,
                carrierName: 'Swift Post',
                service: option.method,
                serviceName: option.method,
                pricePaise: option.shipping_charge.value * 100, // Swift sends INR, not paise
                minDays: option.estimated_transit_days,
                maxDays: option.estimated_transit_days,
            };
        });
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

        // Carrier response: { status, message, data: { consignment_number,
        // reference_id, shipment_state, shipping_method, booked_at } }
        const data = body?.data;

        if (typeof data?.consignment_number !== 'string') {
            throw malformed('Booking response is missing consignment number');
        }

        return {
            carrier: CODE,
            trackingNumber: data.consignment_number,
            carrierStatus: typeof data.shipment_state === 'string'
                ? mapCarrierStatus(CODE, data.shipment_state)
                : 'LABEL_CREATED',
            rawResponse: body,
        };
    },

    /**
     * Carrier response: { status, consignment: { number, state },
     * scans: [{ scan_code, scan_description, scanned_at }] }
     * Returns { carrierStatus, events, estimatedDeliveryAt, rawResponse }.
     */
    async getTracking(trackingNumber) {
        const body = await carrierRequest(
            CODE,
            `${config.swiftPostUrl}/track/${encodeURIComponent(trackingNumber)}`,
            {
                headers: {
                    'x-swift-api-key': config.swiftPostApiKey,
                },
            },
            config.carrierTimeoutMs
        );

        if (
            typeof body?.consignment?.state !== 'string' ||
            !Array.isArray(body?.scans)
        ) {
            throw malformed('Tracking response is missing state or scans');
        }

        return {
            carrierStatus: mapCarrierStatus(CODE, body.consignment.state),
            events: body.scans.map((scan) => ({
                status: mapCarrierStatus(CODE, scan.scan_code),
                description: scan.scan_description ?? null,
                location: null,
                occurredAt: new Date(scan.scanned_at).toISOString(),
            })),
            estimatedDeliveryAt: null,
            rawResponse: body,
        };
    },
};
