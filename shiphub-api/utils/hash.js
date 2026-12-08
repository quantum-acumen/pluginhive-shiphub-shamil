import { createHash } from 'node:crypto';

// JSON.stringify with object keys
function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value);
}

export function generateRequestHash(payload) {
    return createHash('sha256').update(stableStringify(payload)).digest('hex');
}