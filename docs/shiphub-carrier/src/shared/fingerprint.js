
import { createHash } from "node:crypto";

export function createShipmentFingerprint({
    carrierCode,
    reference,
    fromPincode,
    toPincode,
    weightGrams,
    serviceCode
}) {
    const normalized = [
        carrierCode,
        reference,
        fromPincode,
        toPincode,
        weightGrams,
        serviceCode
    ];

    return createHash("sha256")
        .update(JSON.stringify(normalized))
        .digest("hex");
}
