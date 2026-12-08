
const PINCODE_PATTERN = /^\d{6}$/;

export function validateSwiftAvailability(body = {}) {
    const errors = [];

    if (!PINCODE_PATTERN.test(body.origin?.postal_code ?? "")) {
        errors.push("INVALID_ORIGIN_POSTAL_CODE");
    }

    if (!PINCODE_PATTERN.test(body.destination?.postal_code ?? "")) {
        errors.push("INVALID_DESTINATION_POSTAL_CODE");
    }

    if (
        !Number.isInteger(body.package_details?.weight_in_grams) ||
        body.package_details.weight_in_grams < 1
    ) {
        errors.push("INVALID_PACKAGE_WEIGHT");
    }

    return errors;
}

export function validateSwiftShipment(body = {}) {
    const errors = validateSwiftAvailability(body);

    if (
        typeof body.reference_id !== "string" ||
        !body.reference_id.trim()
    ) {
        errors.push("REFERENCE_ID_REQUIRED");
    }

    if (
        !["ECONOMY", "PRIORITY"].includes(
            body.shipping_method
        )
    ) {
        errors.push("INVALID_SHIPPING_METHOD");
    }

    return errors;
}
