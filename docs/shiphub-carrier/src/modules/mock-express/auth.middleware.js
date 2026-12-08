import { config } from "../../config/env.js";
import { carrierAuth } from "../../shared/carrier-auth.js";

export const authenticateMockExpress = carrierAuth({
    header: "authorization",
    scheme: "Bearer",
    expectedKey: config.carriers.mockExpress.apiKey,
    formatError: () => ({
        error: {
            code: "INVALID_API_TOKEN",
            message: "Mock Express authentication failed"
        }
    })
});