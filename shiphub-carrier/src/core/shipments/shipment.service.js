
import {
    createShipmentRecord,
    findShipmentByTrackingNumber,
    getShipmentTrackingHistory
} from "./shipment.repository.js";

export async function createCarrierShipment(input) {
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
        throw new Error(
            "Carrier, reference and tracking number are required"
        );
    }

    if (
        !/^\d{6}$/.test(fromPincode ?? "") ||
        !/^\d{6}$/.test(toPincode ?? "")
    ) {
        throw new Error("Invalid shipment pincode");
    }

    if (
        !Number.isInteger(weightGrams) ||
        weightGrams < 1
    ) {
        throw new Error("Invalid shipment weight");
    }

    if (!serviceCode) {
        throw new Error("Shipping service is required");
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
