
export class CarrierError extends Error {
    constructor(carrier, kind, message, { status, cause } = {}) {
        super(message, { cause });

        this.name = 'CarrierError';
        this.carrier = carrier;
        this.kind = kind;
        this.status = status;
    }
}
