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
See "Both caches" below: Prometheus counters and trace spans.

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
is allowed to be. The TTL is the safety net; changes that ShipHub knows about
clear the cache at once (below).

## Invalidation
`rateCache.invalidateCarrier(code)` removes every `rates:v1:<carrierCode>:*` key
of one carrier, using `SCAN` (never `KEYS`, so Redis is not blocked) and
`UNLINK`. The carrier code is checked against `^[A-Z][A-Z0-9_]*$`, so a caller
can never pass a glob that matches other carriers' keys.

| Event | Trigger | Reason label |
| :--- | :--- | :--- |
| A carrier's rates change (new rate card deployed, contract change) | `POST /internal/carriers/:carrierCode/rates-changed` with `x-internal-key` | `carrier_rates_changed` |
| A carrier is disabled | GraphQL `setCarrierEnabled(carrierCode, enabled: false)` (ADMIN) | `carrier_disabled` |
| A carrier is re-enabled | GraphQL `setCarrierEnabled(carrierCode, enabled: true)` (ADMIN) | `carrier_enabled` |

Disabling clears the carrier's keys even though `shopRates` stops asking it,
so nothing stale is served the moment it is turned back on.

Carriers are enabled or disabled for **all sellers** (`carriers.is_enabled`).
There is no per-seller carrier setting yet. When one is added, it needs no
extra invalidation: the cached value has no seller data and the seller filter
runs before the cache is read.

The database change is committed first. If Redis then fails, the change still
succeeds, `cache.invalidate.failed` is logged at error level, and old rates
can be served until the TTL expires.

## What is never cached
- A failed carrier call (timeout, error, open circuit breaker), so a failure is
  never replayed and the next request retries the carrier.
- An empty answer, which may be temporary.

A cache hit skips the carrier's circuit breaker, and the result carries
`cached: true` (not exposed in GraphQL).

# Both caches

## Hit and miss counts (Prometheus)
Exposed on `/metrics` of `shiphub-api`:

| Metric | Labels | Meaning |
| :--- | :--- | :--- |
| `shiphub_cache_requests_total` | `cache` = `rates` or `tracking`; `result` = `hit`, `miss` or `error` | One per lookup. An `error` (Redis down or bad entry) is also served as a miss, but counted on its own so an outage does not look like a cold cache. |
| `shiphub_cache_invalidated_keys_total` | `cache`; `reason` = `shipment_updated`, `carrier_rates_changed`, `carrier_disabled`, `carrier_enabled` | Keys removed by invalidation. |

```promql
# Hit ratio per cache over the last 5 minutes
sum by (cache) (rate(shiphub_cache_requests_total{result="hit"}[5m]))
  / sum by (cache) (rate(shiphub_cache_requests_total[5m]))
```

The in-memory `stats` object on each cache is kept for tests only.

## In traces
Every lookup is its own span, `cache get rates` or `cache get tracking`, a
child of the request span, with `cache.hit` = `true`/`false`, `cache.name`,
`cache.key`, `db.system = redis`, and `shiphub.carrier` for rates. A failed
read also has `cache.error = true`. In Jaeger, a cached `getShippingRates`
shows a `cache get rates` span with `cache.hit=true` and **no** carrier HTTP
span after it. Logs still carry `cache.hit`, `cache.miss`, `cache.invalidate`
and `cache.error` events at debug level.

## Tests
`shiphub-api/tests/rate-cache-invalidation.test.js`: `invalidateCarrier` removes
every lane of one carrier and nothing else, refuses globs, is a no-op with Redis
off; disabling a carrier and a rate change clear its keys; a Redis failure does
not fail the change; hit/miss/error reach `shiphub_cache_requests_total`.
`shiphub-api/tests/tracing.test.js` checks the `cache get rates` spans carry
`cache.hit` false then true and join the request trace.

`shiphub-api/tests/rate-cache.test.js` uses an in-memory fake client: key
shape, hit after a set, TTL set, empty and failed answers not stored, Redis down
or off falls back without errors, and `shopRates` answers fully from the cache.

`shiphub-api/tests/tracking-cache.test.js` runs against a real `redis-server`
(skipped if it is not installed): repeat read is a hit, an update invalidates,
the TTL is set, and a stopped Redis falls back without errors.
