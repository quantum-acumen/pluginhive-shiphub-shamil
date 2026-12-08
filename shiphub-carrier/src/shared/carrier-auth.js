
import { timingSafeEqual } from "node:crypto";

function safeCompare(provided, expected) {
    if (
        typeof provided !== "string" ||
        typeof expected !== "string"
    ) {
        return false;
    }

    const a = Buffer.from(provided);
    const b = Buffer.from(expected);

    return (
        a.length === b.length &&
        timingSafeEqual(a, b)
    );
}

export function carrierAuth({
    header = "authorization",
    expectedKey,
    scheme,
    formatError
}) {
    if (!expectedKey) {
        throw new Error(
            "Carrier authentication key is missing"
        );
    }

    return function authenticateCarrier(req, res, next) {
        const received = req.get(header);

        
    console.log(expectedKey, received)

        let provided;

        if (scheme) {
            const prefix = `${scheme} `;

            if (received?.startsWith(prefix)) {
                provided = received.slice(prefix.length);
            }
        } else {
            provided = received;
        }

        if (!safeCompare(provided, expectedKey)) {
            return res.status(401).json(
                formatError()
            );
        }

        next();
    };
}


export function setCarrierCode(code) {
    return (req, res, next) => {
        req.carrierCode = code;
        next();
    };
}