# Caching (Redis)

Two caches share one Redis: the tracking cache and the rate cache.
Both follow the same failure rules (below).

# Tracking cache

## What is cached
The Order service's view of one shipment (status, carrier status, carrier,
tracking number, owner) that the `shipmentTracking` GraphQL query starts from.
Event history is **not** served from this cache: it is read from the Tracking
Service on every request (with a timeout and the cached/order copy as fallback),
so a cache hit never hides events the Tracking Service has already stored. Locally this is Redis in Docker
Compose; in AWS the same code works with ElastiCache by changing `REDIS_URL`.

## Key
`tracking:v1:<shipmentId>`

- One entry per shipment. The shipment id is the only input that changes the result.
- `v1` is bumped if the cached shape changes, so old entries are ignored.
- Who may read it is **not** part of the key. The owner is stored in the entry and
  checked on every read, so a seller can never read another seller's shipment.

## TTL
60 seconds (`TRACKING_CACHE_TTL_SECONDS`, 5 to 3600).

Tracking changes in minutes, and the people watching it open the same shipment
repeatedly, so a short TTL removes most repeat database reads. Invalidation
handles real changes immediately. The TTL only limits how long a missed
invalidation can show old data.

## Invalidation
Every write that changes a shipment clears its key after the write commits:
booking confirmed or failed, carrier webhook event applied, tracking refreshed
from the carrier, label saved. This runs in the API and in `shiphub-worker`,
which share the same Redis, so both sides clear the same key.

`refresh: true` skips the cache and pulls from the carrier.

## Failure behaviour
- No `REDIS_URL`, or Redis down: reads count as a miss and the database answers.
  Writes and invalidations are skipped. No request fails because of the cache.
- Commands time out after 300 ms and are not queued while Redis is down.
- Not cached: signed label links (they expire sooner than a long TTL), and any
  request that failed (nothing is stored when the database read throws).

## Hit and miss counts
The cache keeps `hits`, `misses` and `errors` counters and logs `cache.hit`,
`cache.miss`, `cache.invalidate` and `cache.error` events at debug level.
They are exposed as Prometheus counters in Day 34.

# Rate cache

## What is cached
One carrier's normalized rates for one lane and weight: what `adapter.getRates`
returns, before ShipHub marks the cheapest and fastest rates. Code:
`shiphub-api/services/rate-cache.service.js`, used by `shopRates`.

The quotes saved to `shipping_quotes` are **not** cached. Each rate request still
saves its own quotes with their own ids and 15-minute expiry, so booking works
the same whether the rates came from the cache or the carrier. Only the
carrier call is skipped.

## Key
`rates:v1:<carrierCode>:<fromPincode>:<toPincode>:<weightGrams>`

- These are the only inputs the adapters send to a carrier, so they are the
  only inputs that change the answer.
- Weight is in whole grams, as the carriers receive it.
- Per carrier, so one slow or failing carrier does not stop the other's
  cached answer being used.
- The seller is not part of the key. Rates come from the platform's own carrier
  accounts, and the cached value contains no seller data.

## TTL
300 seconds (`RATE_CACHE_TTL_SECONDS`, 5 to 900).

Carrier price lists change rarely, while sellers often re-open the same item
or compare items on the same lane. The cap is 900 seconds (15 minutes), the
life of a saved quote, so a quote is never built from rates older than a quote
is allowed to be. There is no invalidation: ShipHub is not told when a carrier
changes its prices, so the TTL is the only limit.

## What is never cached
- A failed carrier call (timeout, error, open circuit breaker), so a failure is
  never replayed and the next request retries the carrier.
- An empty answer, which may be temporary.

A cache hit skips the carrier's circuit breaker, and the result carries
`cached: true` (not exposed in GraphQL).

# Both caches

## Tests
`shiphub-api/tests/rate-cache.test.js` uses an in-memory fake client: key
shape, hit after a set, TTL set, empty and failed answers not stored, Redis down
or off falls back without errors, and `shopRates` answers fully from the cache.

`shiphub-api/tests/tracking-cache.test.js` runs against a real `redis-server`
(skipped if it is not installed): repeat read is a hit, an update invalidates,
the TTL is set, and a stopped Redis falls back without errors.
