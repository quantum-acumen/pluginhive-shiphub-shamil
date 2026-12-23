
import { CircuitBreaker } from './breaker.js';
import { mockExpress } from './adapters/mock-express.adapter.js';
import { swiftPost } from './adapters/swift-post.adapter.js';
import { config } from '../../../core/config/config.js';

const adapters = [
    mockExpress,
    swiftPost,
];

const breakers = new Map(
    adapters.map((adapter) => [
        adapter.code,
        new CircuitBreaker(adapter.name, config.circuitBreaker),
    ])
);

export const ADAPTERS = Object.freeze(
    Object.fromEntries(
        adapters.map((adapter) => [
            adapter.code,
            Object.freeze({
                code: adapter.code,
                name: adapter.name,

                getRates: (shipment) =>
                    breakers.get(adapter.code).call(
                        () => adapter.getRates(shipment)
                    ),

                createLabel: (shipment) =>
                    breakers.get(adapter.code).call(
                        () => adapter.createLabel(shipment)
                    ),

                getTracking: (trackingNumber) =>
                    breakers.get(adapter.code).call(
                        () => adapter.getTracking(trackingNumber)
                    ),
            }),
        ])
    )
);

export function getCarrierAdapter(code) {
    return ADAPTERS[code] ?? null;
}

export function getBreakerSnapshot() {
    return [...breakers.values()].map(
        (breaker) => breaker.snapshot()
    );
}
