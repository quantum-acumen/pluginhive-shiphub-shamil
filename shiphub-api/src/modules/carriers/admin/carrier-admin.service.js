import { HttpError } from '../../../core/errors/http-error.js';
import { logger } from '../../../core/observability/logger.js';
import { setCarrierEnabled as updateCarrierEnabled } from '../carrier.repository.js';
import { rateCache as defaultRateCache } from '../rates/rate-cache.service.js';

const CARRIER_CODES = new Set(['MOCK_EXPRESS', 'SWIFT_POST']);

function assertCarrierCode(code) {
    if (!CARRIER_CODES.has(code)) throw HttpError.badRequest('Unknown carrier code');
}

// The change is already committed; a Redis failure only means old rates can
// be served until the TTL (RATE_CACHE_TTL_SECONDS) expires. Report, do not fail.
async function clearCarrierRates(rateCache, code, reason) {
    try {
        return await rateCache.invalidateCarrier(code, { reason });
    } catch (error) {
        logger.error('Rate cache invalidation failed; old rates expire with the TTL', {
            event: 'cache.invalidate.failed',
            cache: 'rates',
            carrier: code,
            reason,
            error,
        });
        return 0;
    }
}

/**
 * Turns a carrier on or off for all sellers, then clears its cached rates.
 * Disabled: shopRates stops asking it, and nothing stale is left behind for
 * when it is turned back on. Enabled: the first quotes come fresh.
 */
export async function setCarrierEnabled({ carrierCode, enabled }, { rateCache = defaultRateCache, update = updateCarrierEnabled } = {}) {
    assertCarrierCode(carrierCode);

    const carrier = await update(carrierCode, Boolean(enabled));
    if (!carrier) throw HttpError.notFound('Carrier not found');

    const invalidatedRateKeys = await clearCarrierRates(
        rateCache,
        carrierCode,
        enabled ? 'carrier_enabled' : 'carrier_disabled',
    );

    return {
        code: carrier.code,
        name: carrier.name,
        enabled: carrier.is_enabled,
        invalidatedRateKeys,
    };
}

/** A carrier's rate card changed: drop every cached lane for it. */
export async function carrierRatesChanged({ carrierCode }, { rateCache = defaultRateCache } = {}) {
    assertCarrierCode(carrierCode);
    const invalidatedRateKeys = await clearCarrierRates(rateCache, carrierCode, 'carrier_rates_changed');
    return { carrierCode, invalidatedRateKeys };
}
