/**
 * Escapes special regular expression characters in a string so it can be safely
 * matched as literal text in MongoDB `$regex` or `new RegExp(...)`.
 */
export function escapeRegex(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
