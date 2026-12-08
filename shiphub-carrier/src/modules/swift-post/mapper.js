
import { stableTracking } from "../../shared/tracking-number.js";

export function mapSwiftShipment(body) {
    const reference = body.reference_id.trim();

    return {
        carrierCode: "SWIFT_POST",

        reference,

        trackingNumber: stableTracking(
            "SP",
            reference
        ),

        fromPincode: body.origin.postal_code,

        toPincode: body.destination.postal_code,

        weightGrams:
            body.package_details.weight_in_grams,

        serviceCode: body.shipping_method,

        metadata: {
            source: "SWIFT_POST",
            referenceId: reference
        }
    };
}

export function formatSwiftShipment(shipment, created) {
    return {
        status: "SUCCESS",

        message: created
            ? "Booking completed"
            : "Existing booking retrieved",

        data: {
            consignment_number: shipment.tracking_number,
            reference_id: shipment.reference,
            shipment_state: shipment.current_status,
            shipping_method: shipment.service_code,
            booked_at: shipment.created_at
        }
    };
}

export function formatSwiftTracking(data) {
    const { shipment, history } = data;

    return {
        status: "SUCCESS",

        consignment: {
            number: shipment.tracking_number,
            state: shipment.current_status,
            shipping_method: shipment.service_code
        },

        route: {
            origin_postal_code: shipment.from_pincode,
            destination_postal_code: shipment.to_pincode
        },

        scans: history.map((event) => ({
            scan_code: event.current_status,
            scan_description: event.description,
            scanned_at: event.occurred_at
        }))
    };
}
