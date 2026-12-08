
import { randomUUID } from "node:crypto";

import {
    validateSwiftAvailability,
    validateSwiftShipment
} from "./validator.js";

import {
    mapSwiftShipment,
    formatSwiftShipment,
    formatSwiftTracking
} from "./mapper.js";

import {
    calculateCarrierRates,
    RateError
} from "../../core/rates/rate.service.js";

import {
    createCarrierShipment,
    getCarrierShipment
} from "../../core/shipments/shipment.service.js";

function sendValidationError(res, errors) {
    return res.status(400).json({
        status: "ERROR",
        error_code: "VALIDATION_FAILED",
        error_message: "Request validation failed",
        details: errors
    });
}

export function checkAvailability(req, res) {
    const errors = validateSwiftAvailability(req.body);

    if (errors.length) {
        return sendValidationError(res, errors);
    }

    try {
        const quotes = calculateCarrierRates({
            carrierCode: "SWIFT_POST",
            fromPincode: req.body.origin.postal_code,
            toPincode: req.body.destination.postal_code,
            weightGrams:
                req.body.package_details.weight_in_grams
        });

        return res.json({
            request_reference: randomUUID(),

            available_options: quotes.map((quote) => ({
                method: quote.serviceCode,
                estimated_transit_days: quote.estimatedDays,
                shipping_charge: {
                    value: quote.amount,
                    currency: quote.currency
                }
            }))
        });
    } catch (error) {
        if (error instanceof RateError) {
            return res.status(422).json({
                status: "ERROR",
                error_code: error.code,
                error_message: error.message
            });
        }

        throw error;
    }
}

export async function bookShipment(req, res) {
    const errors = validateSwiftShipment(req.body);

    if (errors.length) {
        return sendValidationError(res, errors);
    }

    const input = mapSwiftShipment(req.body);

    const result = await createCarrierShipment(input);

    return res.status(result.created ? 201 : 200).json(
        formatSwiftShipment(
            result.shipment,
            result.created
        )
    );
}

export async function trackShipment(req, res) {
    const data = await getCarrierShipment(
        "SWIFT_POST",
        req.params.trackingNumber
    );

    if (!data) {
        return res.status(404).json({
            status: "ERROR",
            error_code: "CONSIGNMENT_NOT_FOUND",
            error_message: "Consignment does not exist"
        });
    }

    return res.json(formatSwiftTracking(data));
}
