import { config } from "../../config/env.js";
import { carrierAuth } from "../../shared/carrier-auth.js";

export const authenticateSwiftPost = carrierAuth({
    header: "x-swift-api-key",
    expectedKey: config.carriers.swiftPost.apiKey,

    formatError: () => ({
        status: "ERROR",
        error_code: "AUTH_FAILED",
        error_message: "Invalid Swift Post API key"
    })
});