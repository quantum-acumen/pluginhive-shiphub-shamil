import { fail, ok } from "../lib/validation.js";

export function validateNewShipment(shipmentData) {
    const errors = {};

    // Validate object
    if (
        !shipmentData ||
        typeof shipmentData !== 'object' ||
        Array.isArray(shipmentData)
    ) {
        return fail({ body: 'Request body must be an object' })
    }

    // Check required fields
    for (const field of REQUIRED_SHIPMENT_FIELDS) {
        if (
            typeof shipmentData[field] !== 'string' ||
            !shipmentData[field].trim()
        ) {
            errors[field] = `${field} is required`;
        }
    }

    // Check unknown fields
    for (const field of Object.keys(shipmentData)) {
        if (!ALLOWED_SHIPMENT_FIELDS.has(field)) {
            errors[field] = `${field} is not allowed`;
        }
    }

    // Validate carrier
    if (
        typeof shipmentData.carrier === 'string' &&
        !ALLOWED_CARRIERS.has(shipmentData.carrier.trim())
    ) {
        errors.carrier = 'Carrier must be DHL, FedEx, or UPS';
    }

    // Validate tracking number
    if (typeof shipmentData.trackingNumber === 'string') {
        const trackingNumber = shipmentData.trackingNumber.trim();

        if (trackingNumber.length < 5 || trackingNumber.length > 40) {
            errors.trackingNumber =
                'Tracking number must be between 5 and 40 characters';
        }
    }

    if (Object.keys(errors).length > 0) {
        return fail(errors);
    }

    return ok({
        carrier: shipmentData.carrier.trim(),
        trackingNumber: shipmentData.trackingNumber.trim(),
    });
}