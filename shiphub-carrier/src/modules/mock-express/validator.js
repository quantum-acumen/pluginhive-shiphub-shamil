
const PINCODE_PATTERN = /^\d{6}$/;

export function validateMockExpressRate(body = {}) {
    const errors = [];

    if (!PINCODE_PATTERN.test(body.from_pincode ?? "")) {
        errors.push("Invalid from_pincode");
    }

    if (!PINCODE_PATTERN.test(body.to_pincode ?? "")) {
        errors.push("Invalid to_pincode");
    }

    if (
        !Number.isInteger(body.weight_grams) ||
        body.weight_grams < 1
    ) {
        errors.push("Invalid weight_grams");
    }

    return errors;
}

export function validateMockExpressShipment(body = {}) {
    const errors = validateMockExpressRate({
        from_pincode: body.pickup_pincode,
        to_pincode: body.delivery_pincode,
        weight_grams: body.parcel?.weight
    });

    if (
        typeof body.order_reference !== "string" ||
        !body.order_reference.trim()
    ) {
        errors.push("Invalid order_reference");
    }

    if (
        !["STANDARD", "EXPRESS"].includes(body.service)
    ) {
        errors.push("Invalid service");
    }

    return errors;
}
