
import { stableTracking } from "../../shared/tracking-number.js";

export function mapMockExpressShipment(body) {
    const reference = body.order_reference.trim();

    return {
        carrierCode: "MOCK_EXPRESS",

        reference,

        trackingNumber: stableTracking(
            "MX",
            reference
        ),

        fromPincode: body.pickup_pincode,
        toPincode: body.delivery_pincode,

        weightGrams: body.parcel.weight,

        serviceCode: body.service,

        metadata: {
            source: "MOCK_EXPRESS",
            orderReference: reference
        }
    };
}

export function formatMockExpressShipment(shipment, created) {
    return {
        success: true,

        message: created
            ? "Shipment created successfully"
            : "Existing shipment returned",

        shipment: {
            reference: shipment.reference,
            tracking_number: shipment.tracking_number,
            status: shipment.current_status,
            service: shipment.service_code,
            weight_grams: shipment.weight_grams,
            created_at: shipment.created_at
        }
    };
}

export function formatMockExpressTracking(data) {
    const { shipment, history } = data;

    return {
        success: true,

        tracking_number: shipment.tracking_number,

        shipment_status: shipment.current_status,

        service: shipment.service_code,

        origin_pincode: shipment.from_pincode,

        destination_pincode: shipment.to_pincode,

        tracking_history: history.map((event) => ({
            status: event.current_status,
            previous_status: event.previous_status,
            description: event.description,
            timestamp: event.occurred_at
        }))
    };
}
