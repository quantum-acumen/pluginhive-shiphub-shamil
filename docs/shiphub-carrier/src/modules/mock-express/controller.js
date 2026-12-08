
import { randomUUID } from "node:crypto";

import {
    validateMockExpressRate,
    validateMockExpressShipment
} from "./validator.js";

import {
    mapMockExpressShipment,
    formatMockExpressShipment,
    formatMockExpressTracking
} from "./mapper.js";

import {
    calculateCarrierRates,
    RateError
} from "../../core/rates/rate.service.js";

import {
    createCarrierShipment,
    getCarrierShipment
} from "../../core/shipments/shipment.service.js";

function badRequest(res, errors) {
    return res.status(400).json({
        error: {
            code: "BAD_REQUEST",
            message: "Invalid request",
            details: errors
        }
    });
}

export function getRates(req, res) {
    const errors = validateMockExpressRate(req.body);

    if (errors.length) {
        return badRequest(res, errors);
    }

    try {
        const quotes = calculateCarrierRates({
            carrierCode: "MOCK_EXPRESS",
            fromPincode: req.body.from_pincode,
            toPincode: req.body.to_pincode,
            weightGrams: req.body.weight_grams
        });

        console.log(quotes, "asi")

        return res.json({
            request_id: randomUUID(),

            quotes: quotes.map((quote) => ({
                service_code: quote.serviceCode,
                estimated_days: quote.estimatedDays,
                amount_paise: quote.amount,
                currency: quote.currency
            }))
        });
    } catch (error) {
        if (error instanceof RateError) {
            return res.status(422).json({
                error: {
                    code: error.code,
                    message: error.message
                }
            });
        }

        throw error;
    }
}

export async function createShipment(req, res) {
    const errors = validateMockExpressShipment(req.body);

    if (errors.length) {
        return badRequest(res, errors);
    }

    const input = mapMockExpressShipment(req.body);

    const result = await createCarrierShipment(input);

    return res.status(result.created ? 201 : 200).json(
        formatMockExpressShipment(
            result.shipment,
            result.created
        )
    );
}

export async function trackShipment(req, res) {
    const data = await getCarrierShipment(
        "MOCK_EXPRESS",
        req.params.trackingNumber
    );

    if (!data) {
        return res.status(404).json({
            error: {
                code: "SHIPMENT_NOT_FOUND",
                message: "Tracking number not found"
            }
        });
    }

    return res.json(
        formatMockExpressTracking(data)
    );
}
