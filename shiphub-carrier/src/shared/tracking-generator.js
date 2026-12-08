// shared/tracking-generator.js
import { createHash } from "node:crypto";

export function stableTracking(prefix, reference) {
  const suffix = createHash("sha256")
    .update(reference)
    .digest("hex")
    .slice(0, 10)
    .toUpperCase();

  return `${prefix}${suffix}`;
}