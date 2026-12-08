import { Router } from "express";

import {
    authenticateMockExpress
} from "./auth.middleware.js";

import {
    getRates,
    createShipment,
    trackShipment
} from "./controller.js";
import { setCarrierCode } from "../../shared/carrier-auth.js";

const router = Router();

router.use(authenticateMockExpress);
router.use(setCarrierCode("MOCK_EXPRESS"));

router.post("/rates", getRates);

router.post("/shipments", createShipment);

router.get(
    "/shipments/:trackingNumber",
    trackShipment
);

export default router;