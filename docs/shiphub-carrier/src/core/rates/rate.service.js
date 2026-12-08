
import {
    findPincode,
    getPincodeZone
} from "./pincode-registry.js";

const CARRIER_RATES = {
    MOCK_EXPRESS: {
        STANDARD: {
            base: 50,
            perKg: 15,
            zoneMultiplier: {
                SAME: 1,
                SOUTH: 1.2,
                NORTH: 1.5,
                METRO: 1.3
            },
            estimatedDays: {
                SAME: 1,
                SOUTH: 4,
                NORTH: 5,
                METRO: 4
            }
        },

        EXPRESS: {
            base: 80,
            perKg: 25,
            zoneMultiplier: {
                SAME: 1,
                SOUTH: 1.3,
                NORTH: 1.7,
                METRO: 1.4
            },
            estimatedDays: {
                SAME: 1,
                SOUTH: 2,
                NORTH: 3,
                METRO: 2
            }
        }
    },

    SWIFT_POST: {
        ECONOMY: {
            base: 40,
            perKg: 12,
            zoneMultiplier: {
                SAME: 1,
                SOUTH: 1.1,
                NORTH: 1.4,
                METRO: 1.25
            },
            estimatedDays: {
                SAME: 2,
                SOUTH: 5,
                NORTH: 6,
                METRO: 5
            }
        },

        PRIORITY: {
            base: 75,
            perKg: 22,
            zoneMultiplier: {
                SAME: 1,
                SOUTH: 1.25,
                NORTH: 1.6,
                METRO: 1.35
            },
            estimatedDays: {
                SAME: 1,
                SOUTH: 2,
                NORTH: 3,
                METRO: 2
            }
        }
    }
};

const MAX_WEIGHT_GRAMS = 30_000;

export class RateError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

export function calculateCarrierRates({
    carrierCode,
    fromPincode,
    toPincode,
    weightGrams
}) {
    if (!Number.isInteger(weightGrams) || weightGrams < 1) {
        throw new RateError(
            "INVALID_WEIGHT",
            "Weight must be a positive integer"
        );
    }

    if (weightGrams > MAX_WEIGHT_GRAMS) {
        throw new RateError(
            "WEIGHT_LIMIT_EXCEEDED",
            "Maximum shipment weight is 30 kg"
        );
    }

    const origin = findPincode(fromPincode);
    const destination = findPincode(toPincode);

    console.log(origin,fromPincode, destination, toPincode)

    if (!origin || !destination) {
        throw new RateError(
            "UNSERVICEABLE_PINCODE",
            "Pickup or delivery pincode is not serviceable"
        );
    }

    const originZone = getPincodeZone(fromPincode);
    const destinationZone = getPincodeZone(toPincode);

    const zone = origin.city === destination.city
        ? "SAME"
        : destinationZone;

    const services = CARRIER_RATES[carrierCode];

    if (!services) {
        throw new RateError(
            "UNKNOWN_CARRIER",
            "Unsupported carrier"
        );
    }

    const weightKg = weightGrams / 1000;

    return Object.entries(services).map(
        ([serviceCode, config]) => {
            const multiplier =
                config.zoneMultiplier[zone];

            const amount = Math.ceil(
                (
                    config.base +
                    weightKg * config.perKg
                ) * multiplier
            );

            return {
                serviceCode,
                amount,
                currency: "INR",
                estimatedDays:
                    config.estimatedDays[zone]
            };
        }
    );
}
