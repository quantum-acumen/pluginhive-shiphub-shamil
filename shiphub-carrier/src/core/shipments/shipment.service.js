
import { recordLabel } from "../../shared/metrics.js";

import {
    ShipmentReferenceConflictError,
    createShipmentRecord,
    findShipmentByTrackingNumber,
    getShipmentTrackingHistory
} from "./shipment.repository.js";

export async function createCarrierShipment(input) {
    try {
        const result = await validateAndCreate(input);
        recordLabel(input?.carrierCode, result.created ? "created" : "replayed");
        return result;
    } catch (error) {
        const rejected =
            error instanceof ShipmentReferenceConflictError || error?.code === "INVALID_SHIPMENT";
        recordLabel(input?.carrierCode, rejected ? "rejected" : "error");
        throw error;
    }
}

function invalid(message) {
    const error = new Error(message);
    error.code = "INVALID_SHIPMENT";
    return error;
}

async function validateAndCreate(input) {
    const {
        carrierCode,
        reference,
        trackingNumber,
        fromPincode,
        toPincode,
        weightGrams,
        serviceCode
    } = input;

    if (!carrierCode || !reference || !trackingNumber) {
        throw invalid(
            "Carrier, reference and tracking number are required"
        );
    }

    if (
        !/^\d{6}$/.test(fromPincode ?? "") ||
        !/^\d{6}$/.test(toPincode ?? "")
    ) {
        throw invalid("Invalid shipment pincode");
    }

    if (
        !Number.isInteger(weightGrams) ||
        weightGrams < 1
    ) {
        throw invalid("Invalid shipment weight");
    }

    if (!serviceCode) {
        throw invalid("Shipping service is required");
    }

    return await createShipmentRecord(input);
}

export async function getCarrierShipment(
    carrierCode,
    trackingNumber
) {
    if (!carrierCode || !trackingNumber) {
        throw new Error(
            "Carrier and tracking number are required"
        );
    }

    const shipment = await findShipmentByTrackingNumber(
        carrierCode,
        trackingNumber
    );

    if (!shipment) {
        return null;
    }

    const history = await getShipmentTrackingHistory(
        shipment.id
    );

    return {
        shipment,
        history
    };
}
