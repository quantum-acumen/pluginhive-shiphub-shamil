import { Router } from "express";

import {
    authenticateSwiftPost
} from "./auth.middleware.js";

import {
    checkAvailability,
    bookShipment,
    trackShipment
} from "./controller.js";
import { setCarrierCode } from "../../shared/carrier-auth.js";

const router = Router();

router.use(authenticateSwiftPost);
router.use(setCarrierCode("SWIFT_POST"));

router.post("/availability", checkAvailability);

router.post("/book", bookShipment);

router.get(
    "/track/:trackingNumber",
    trackShipment
);

export default router;