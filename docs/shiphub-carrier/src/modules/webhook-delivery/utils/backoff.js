export function fullJitterDelay(
    attempt,
    { baseMs = 1000, capMs = 30000, random = Math.random } = {},
) {
    if (!Number.isInteger(attempt) || attempt < 1) {
        throw new TypeError("attempt must be a positive integer");
    }

    const ceiling = Math.min(
        capMs,
        baseMs * 2 ** (attempt - 1),
    );

    const sample = Number(random());

    if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
        throw new TypeError("random must return a number between 0 and 1");
    }

    return Math.floor(sample * (ceiling + 1));
}