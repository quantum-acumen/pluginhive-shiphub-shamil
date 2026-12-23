/**
 * A queue message that can never succeed (bad payload, unknown shipment).
 * Workers delete these instead of retrying them.
 */
export class PermanentError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = 'PermanentError';
    }
}
