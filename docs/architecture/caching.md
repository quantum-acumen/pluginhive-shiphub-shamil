# Tracking cache (Redis)

## What is cached
The tracking view of one shipment (status, carrier status, events) that the
`shipmentTracking` GraphQL query returns. Locally this is Redis in Docker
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

## Tests
`shiphub-api/tests/tracking-cache.test.js` runs against a real `redis-server`
(skipped if it is not installed): repeat read is a hit, an update invalidates,
the TTL is set, and a stopped Redis falls back without errors.
