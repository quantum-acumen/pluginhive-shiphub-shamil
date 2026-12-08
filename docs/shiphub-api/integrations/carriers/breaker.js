
import { CarrierError } from "./error.js";

export class CircuitBreaker {
    constructor(
        name,
        {
            threshold = 15, //3
            cooldownMs = 30, //30000
            now = Date.now,
        } = {}
    ) {
        this.name = name;
        this.threshold = threshold;
        this.cooldownMs = cooldownMs;
        this.now = now;

        this.failures = 0;
        this.state = 'closed';
        this.openedAt = 0;
        this.probeInFlight = false;
    }

    isTransientFailure(error) {
        return [
            'timeout',
            'unavailable',
            'bad_response',
        ].includes(error?.kind);
    }

    async call(fn) {
        if (this.state === 'open') {
            const retryAfterMs =
                this.cooldownMs - (this.now() - this.openedAt);

            if (retryAfterMs > 0) {
                throw new CarrierError(
                    this.name,
                    'breaker_open',
                    `Circuit is open. Retry in ${Math.ceil(retryAfterMs / 1000)} seconds`
                );
            }

            this.state = 'half_open';
        }

        const isProbe = this.state === 'half_open';

        if (isProbe) {
            if (this.probeInFlight) {
                throw new CarrierError(
                    this.name,
                    'breaker_open',
                    'Recovery probe is already running'
                );
            }

            this.probeInFlight = true;
        }

        try {
            const result = await fn();

            // Do not let an older in-flight request close a breaker
            // that another request has already opened.
            if (isProbe || this.state === 'closed') {
                this.failures = 0;
                this.state = 'closed';
                this.openedAt = 0;
            }

            return result;
        } catch (error) {
            if (!this.isTransientFailure(error)) {
                // A non-transient response proves the carrier responded.
                if (isProbe) {
                    this.state = 'closed';
                    this.failures = 0;
                    this.openedAt = 0;
                }

                throw error;
            }

            this.failures += 1;

            if (isProbe || this.failures >= this.threshold) {
                this.state = 'open';
                this.openedAt = this.now();
            }

            throw error;
        } finally {
            if (isProbe) {
                this.probeInFlight = false;
            }
        }
    }

    snapshot() {
        return {
            name: this.name,
            state: this.state,
            failures: this.failures,
            openedAt: this.openedAt,
            probeInFlight: this.probeInFlight,
        };
    }
}
