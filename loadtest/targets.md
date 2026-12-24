# Load test targets

Written before the first run, so the tests judge the system against what it
needs, not against what it happens to do.

## The two endpoints

| | Rates | Carrier webhook |
|---|---|---|
| Request | `POST /graphql` `getShippingRates(input: {itemId})` | `POST /webhooks/carriers` (Mock Express status event) |
| Who sends it | a logged-in seller, from "Get rates" on a pending item | the carrier, signed with its webhook secret |
| What it does while the caller waits | item lookup (MongoDB), enabled carriers (PostgreSQL), one quote call per carrier (HTTP to ShipHub's mock carriers, cached in Redis where Redis is configured), quotes saved (PostgreSQL) | signature check, shipment lookup (PostgreSQL), publish to two SQS queues; the workers do the rest after the 202 |
| Test | [rates.js](rates.js) | [webhook.js](webhook.js) |

## Busiest expected traffic

The demo business is the seed: 5 sellers and 5,000 orders.

- **Rates: 2 requests/s in the busiest minute.** A seller dispatching for the
  day works through pending items one by one: open item, get rates, buy a
  label, about one item every 10–15 s while busy. With all 5 sellers
  dispatching at the same time, that is 0.3–0.5 rates/s. Re-quotes are common
  (another service, a corrected weight), and the dispatch hour is bunched, so
  the busiest minute is set at about 4× that: **2/s (120 a minute).**
- **Carrier webhook: 3 requests/s in the busiest minute.** Each shipment
  produces 6–10 carrier events (picked up, in transit, hubs, out for delivery,
  delivered). At about 1,500 shipments a day, that is 9,000–15,000 events a
  day, about 0.1–0.2/s on average. Carriers scan in batches when a truck
  reaches a hub, and resend in bursts after their own outages, so the busiest
  minute is set at 15–20× the average: **3/s (180 a minute).**

Both fit under the api's own rate limits, which bound what any single caller
can send, whatever the server could handle:

- GraphQL: 120 requests a minute **per seller**, so 2/s for each seller.
- Webhooks: 300 a minute **per source IP**, so 5/s from one carrier address.
- Auth: 20 requests per IP per 15 minutes (login, refresh, public key).

## Targets

| | p95 | p99 | Failures | Why |
|---|---|---|---|---|
| Rates | < 800 ms | < 1,500 ms | < 1% | A person is waiting on a button. Under a second feels immediate for a page that calls two carriers. A failed rate request is retried by the seller, so 1% is tolerable but visible. |
| Carrier webhook | < 300 ms | < 800 ms | < 0.5% | The carrier waits for the 202 and times out (Mock Express gives up after 10 s), and slow acknowledgements back up its outbox. The api only checks, looks up and enqueues, so it should be fast. A failed webhook is retried by the carrier, but each failure delays a seller's tracking. |

"Failure" means the request did not do its job, not only an HTTP error:

- rates: a GraphQL error, or no carrier quoted at all;
- webhook: any answer other than 202.

Each test fails by itself when a threshold is crossed (`k6` exits non-zero).

## Profiles (open model: requests arrive at a set rate)

| Profile | Shape | Purpose |
|---|---|---|
| smoke | half the busiest rate, 30 s | the test and the system work at all |
| load | 1 min ramp, 5 min at the busiest rate, 20 s down | the baseline: does the busiest minute meet the targets? |
| stress | steps of 1×, 2×, 3×, 4×, 6×, 8× the busiest rate, 2 min each | where it stops meeting the targets, and whose limit that is |
| spike | 1 min at 1×, 10 s jump to 5×, 1 min there, back to 1× for 2 min | a sudden burst, and whether it recovers |

At most 30 virtual users. Load comes only from ShipHub's own test runner, and
only ShipHub's own mock carriers sit behind the api.
