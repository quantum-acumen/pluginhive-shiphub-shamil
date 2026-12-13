
import { performance } from 'node:perf_hooks';
import { ADAPTERS } from '../integrations/carriers/index.js';
import { rateCache as defaultRateCache } from './rate-cache.service.js';

const UNAVAILABLE_MESSAGES = {
    timeout: 'did not respond in time',
    unavailable: 'is unavailable',
    rejected: 'rejected the request',
    bad_response: 'returned an invalid response',
    breaker_open: 'is temporarily paused',
};

function getCarrierCode(record) {
    return record.carrierCode ?? record.code;
}

function normalizeFailure(error, adapter, record, responseTimeMs) {
    const kind = error?.kind ?? 'unavailable';

    return {
        carrier: getCarrierCode(record),
        carrierName: adapter?.name ?? record.name,
        status: kind === 'timeout'
            ? 'TIMEOUT'
            : kind === 'breaker_open'
                ? 'CIRCUIT_OPEN'
                : 'FAILED',
        responseTimeMs,
        rates: [],
        error: {
            kind,
            message: `${adapter?.name ?? record.name} ${
                UNAVAILABLE_MESSAGES[kind] ?? 'is unavailable'
            }`,
            retryable: Boolean(error?.retryable),
        },
    };
}

export async function shopRates({
    itemId,
    sellerId,
    fromPincode,
    toPincode,
    weightKg,
    carrierRecords,
    rateCache = defaultRateCache,
}) {
    
    const shipment = {
        sellerId,
        fromPincode,
        toPincode,
        weightKg,
    };

    const results = await Promise.all(
        carrierRecords.map(async (record) => {
            const code = getCarrierCode(record);
            const adapter = ADAPTERS[code];

            if (!adapter) {
                return {
                    carrier: code,
                    carrierName: record.name,
                    status: 'FAILED',
                    responseTimeMs: 0,
                    rates: [],
                    error: {
                        kind: 'unavailable',
                        message: 'No adapter configured',
                        retryable: false,
                    },
                };
            }

            const startedAt = performance.now();

            // Cache first: a hit skips the carrier call (and its breaker).
            const cachedRates = await rateCache.get(code, shipment);

            if (cachedRates) {
                return {
                    carrier: code,
                    carrierName: adapter.name,
                    status: 'SUCCESS',
                    responseTimeMs: Math.round(performance.now() - startedAt),
                    rates: cachedRates,
                    error: null,
                    cached: true,
                };
            }

            try {

                const rates = await adapter.getRates(shipment);
 
                const responseTimeMs = Math.round(
                    performance.now() - startedAt
                );

                if (!Array.isArray(rates)) {
                    throw Object.assign(
                        new Error('Carrier returned invalid rates'),
                        { kind: 'bad_response' }
                    );
                }

                await rateCache.set(code, shipment, rates);

                return {
                    carrier: code,
                    carrierName: adapter.name,
                    status: 'SUCCESS',
                    responseTimeMs,
                    rates,
                    error: null,
                    cached: false,
                };
            } catch (error) {
   
                return normalizeFailure(
                    error,
                    adapter,
                    record,
                    Math.round(performance.now() - startedAt)
                );
            }
        })
    );

    const available = results.flatMap((result) => result.rates);

    available.sort((a, b) =>
        a.pricePaise - b.pricePaise ||
        (a.maxDays ?? Infinity) - (b.maxDays ?? Infinity)
    );

    const cheapest = available.reduce(
        (best, rate) =>
            !best || rate.pricePaise < best.pricePaise
                ? rate
                : best,
        null
    );

    const fastest = available.reduce(
        (best, rate) =>
            !best || (rate.maxDays ?? Infinity) <
                (best.maxDays ?? Infinity)
                ? rate
                : best,
        null
    );

    const decoratedRates = available.map((rate) => ({
        // quoteId: randomUUID(),
        currency: 'INR',
        ...rate,
        cheapest: rate === cheapest,
        fastest: rate === fastest,
    }));

    return {
        fromPincode,
        toPincode,
        weightKg,

        itemId,
        results: results.map((result) => ({
            ...result,
            rates: decoratedRates.filter(
                (rate) => rate.carrier === result.carrier
            ),
        })),

        rates: decoratedRates,

        totalQuotes: decoratedRates.length,

        successfulCarriers: results.filter(
            (result) => result.status === 'SUCCESS'
        ).length,

        failedCarriers: results.filter(
            (result) => result.status !== 'SUCCESS'
        ).length,
        
        completedAt: String(Date.now())
    };
}
