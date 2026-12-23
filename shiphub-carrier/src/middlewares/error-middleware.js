import {
    ShipmentReferenceConflictError
} from "../core/shipments/shipment.repository.js";
import { logger } from "../shared/logger.js";

export function errorHandler(error, req, res, next) {
    if (res.headersSent) {
        return next(error);
    }

    if (error instanceof ShipmentReferenceConflictError) {
        const carrier = req.carrierCode;

        if (carrier === "SWIFT_POST") {
            return res.status(409).json({
                status: "ERROR",
                error_code: "REFERENCE_CONFLICT",
                error_message: error.message
            });
        }

        return res.status(409).json({
            error: {
                code: "REFERENCE_CONFLICT",
                message: error.message
            }
        });
    }

    logger.error("Unhandled request error", { event: "http.error", path: req.path, error });

    if (req.carrierCode === "SWIFT_POST") {
        return res.status(500).json({
            status: "ERROR",
            error_code: "INTERNAL_ERROR",
            error_message: "An internal server error occurred"
        });
    }

    return res.status(500).json({
        error: {
            code: "INTERNAL_ERROR",
            message: "An internal server error occurred"
        }
    });
}
