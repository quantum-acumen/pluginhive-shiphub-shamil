
import { createHash } from "node:crypto";

export function stableTracking(prefix, reference) {
    if (!prefix || !reference) {
        throw new Error(
            "Tracking prefix and reference are required"
        );
    }

    const suffix = createHash("sha256")
        .update(reference)
        .digest("hex")
        .slice(0, 12)
        .toUpperCase();

    return `${prefix}${suffix}`;
}
