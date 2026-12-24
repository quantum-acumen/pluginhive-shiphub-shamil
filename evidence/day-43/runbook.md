# Runbook: ShipHub load tests, one bottleneck, the stress ceiling (Day 43)

Deployed again from infrastructure code on 2026-12-24, with the AWS Budget alert
kept, and verified at all four Day 42 levels before any load test
(`15-post-deploy.txt`: services, targets, ready, internal, journey and telemetry
all PASS). Times are UTC. The account ID is masked everywhere as `<account>`.

**Every number here was measured from inside AWS:** k6 runs as a Fargate task
in ap-southeast-2, in the same VPC as the system, and goes through the public
ALB like a real client. No AWS number was taken from the laptop. Laptop
numbers (the local stack) are labelled *laptop* wherever they appear.

## What was measured

Targets and the busiest expected traffic were written before the first run
(`loadtest/targets.md`):

| | busiest expected | p95 | p99 | failures |
|---|---|---|---|---|
| rates (`getShippingRates`, logged-in sellers with carrier accounts) | 2/s | < 800 ms | < 1,500 ms | < 1% |
| carrier webhook (real shipments, signed like the carrier) | 3/s | < 300 ms | < 800 ms | < 0.5% |

Two k6 tests, both open-model (arrival rate), each with smoke, load, stress
and spike profiles and its own thresholds, so each passes or fails by itself
(`loadtest/rates.js`, `loadtest/webhook.js`). Passwords and the webhook secret
come from SSM through the task definition, never from code or logs.

Baselines (load profile: 1 min ramp, 5 min at the target, from Fargate):

| | requests | throughput | p50 | p95 | p99 | failed | result |
|---|---|---|---|---|---|---|---|
| rates load | 695 | 1.69/s | 168 ms | 239 ms | 259 ms | 0% | PASS |
| webhook load | 1,042 | 2.60/s | 16 ms | 54 ms | 117 ms | 0% | PASS |

Throughput includes the ramp. The busiest minutes were 2.17/s and 3.03/s.

**What failed, looked at first:** nothing at the front door. There were 0 5xx
errors and 0 k6 failures. But in the webhook run, the **queue behind the 202
failed silently**:

- `shiphub-queue` took 180 events a minute and removed 47 a minute;
- 852 messages were waiting, and the oldest was 12.8 minutes old.

The webhook response time cannot show this, because the api answers before the
work is done.

## The bottleneck: api-worker, 3 s of sleep per message

Found by the method, in this order:

1. **The saturated resource.** `shiphub-queue` removed a flat 46–48 messages a
   minute with exactly 3 in flight, which is `SHIPMENT_WEBHOOK_CONCURRENCY=3`.
   The api-worker's CPU stayed under 20%, so the worker was waiting, not working
   (`bottleneck-webhook-queue.txt`).
2. **The slowest traces.** Each message took 3.8 s in the api-worker logs
   (p50 3,820 ms, p95 3,932 ms).
3. **A span's own time.** In the trace, `projection order_status_view` lasts
   3,530 ms, and 3,000 ms of it has no child span (`xray-webhook-load-before.txt`).
   That is `PROJECTION_DELAY_MS=3000`, a delay the Day 38 debug exercise added
   and left switched on in the task definitions.

**The hypothesis:** the api-worker is capped at 3 / 3.8 s = 0.78 messages/s,
because every message sleeps 3 s. Removing the sleep should bring each message
down to about 0.85 s (its Atlas round trips), so the ceiling rises to about
3.5/s and there is no backlog at 3/s.

**The one change:** `PROJECTION_DELAY_MS` set from 3000 to 0 in the four api
task definitions (commit `4f6f356`). This is config only: the images stayed at
`ac859f6`.

**The same test, run again** (`webhook load after`):

| webhook load at 3/s | before | after |
|---|---|---|
| k6 p50 / p95 / p99 | 16 / 54 / 117 ms | 22 / 83 / 132 ms |
| k6 failed | 0% | 0% |
| queue removed per minute | 46–48 (flat) | 179–181, as many as arrive |
| messages waiting, busiest minute / peak | 212 / 852 | 0 / 0 |
| oldest message | up to 12.8 min | 0 s |
| api-worker time per message, p50 / p95 / p99 | 3,820 / 3,932 / 4,125 ms | 798 / 1,016 / 1,191 ms |
| webhook in to worker done (X-Ray), p50 / p95 | 614 s / 736 s | 0.83 s / 1.13 s |
| api-worker CPU (max) | 18.8% | 50.4% (doing the work now) |

The k6 latency barely moved, as expected: the api answered 202 straight away
in both runs. The improvement is behind the 202. While the before backlog
drained on the new task definition, the worker removed 212 a minute, which is
**3.5/s, the ceiling predicted in the hypothesis**. The change is kept.

### Rerun on exactly the same data (after review)

The first pair used 20 and 21 shipments. `webhook.js` now takes exactly 20, the first by reference, and logs a
fingerprint. Both reruns used dataset `3606b5e5c649` with the same script, rate (3/s) and Fargate runner. "Before" was
restored with `deploy.sh rollback api-worker 8` (the 3 s delay); "after" is revision 9.

- The queue removed 45–47 a minute before and 179–180 after.
- Peak waiting was 737 before and 3 after.
- The worker took p50 3,808 ms per message before and 886 ms after.
- From webhook in to worker done, p50 was 423 s before and 1.0 s after.

Atlas, from its metrics pages: about 2–3 ops/s before and 10–22 ops/s after on the primary, 18 connections, against M0
limits of 100 ops/s and 500 connections. Atlas is not saturated. It costs about 150 ms per round trip, five round
trips per message (`bottleneck-webhook-same-data.txt`, `atlas-*.png`).

## What was decided not to change, and why

- **Rates: one MongoDB Atlas round trip of about 152 ms per request**, more than
  half of every rates request (`xray-rates-load-before.txt`).
  - Atlas (M0) is outside ap-southeast-2: its IP is not in AWS's published
    ranges for the region.
  - The two Atlas spans in each trace are one query, recorded by both the
    Mongoose and the driver instrumentation.
  - Rates was not saturated: api CPU 33%, RDS 4%, no queue. Its p95 of 239 ms
    is a third of the 800 ms target.
  - A cache for the order-item lookup was written and then reverted before it
    was deployed (commit `137543d`): one change per rerun, and the change goes
    to the saturated part.
- **The ~0.8 s per webhook message:** this is five sequential Atlas round
  trips. It is fine at 3/s, and it is the next ceiling (see the stress results
  below).
- **The rate limits:** they are protection, not a bug. Raising them to pass a
  stress test would remove the protection.

## Stress, after the fix: the ceiling, whose limit it is, the decision

The stress profile steps the arrival rate through 1×, 2×, 3×, 4×, 6× and 8× the
target, with a 20 s ramp and 100 s at each step.

**Rates** (`k6-rates-stress-after.txt`, `saturation-rates-stress-after.txt`):

| step | rate | requests | p50 | p95 | p99 | failed |
|---|---|---|---|---|---|---|
| 1× | 2/s | 239 | 177 ms | 230 ms | 325 ms | 0% |
| 2× | 4/s | 460 | 175 ms | 229 ms | 307 ms | 0% |
| 3× | 6/s | 700 | 177 ms | 249 ms | 293 ms | 0% |
| 4× | 8/s | 940 | 173 ms | 253 ms | 402 ms | 0.21% |
| 6× | 12/s | 1,400 | 174 ms | 298 ms | 464 ms | 27.14% (429) |
| 8× | 16/s | 2,041 | 171 ms | 336 ms | 688 ms | 42.23% (429) |

- **The ceiling is about 9.5 rates/s, about 5× the busiest expected traffic.**
- **Whose limit it is: ShipHub's own GraphQL rate limit**, 120 a minute per
  seller × 5 sellers = 10/s. Successful requests leveled off at about 570 a
  minute. Above that, every extra request got 429.
- There were 0 5xx errors. At 16.65/s the api was at 47.9% CPU, the carrier at
  48.1% and RDS at 6.1%, so the servers had about twice that headroom left.
- **Decision: keep it.** The limit is per seller, so the system's ceiling grows
  with the number of sellers. For one seller, 2/s is more than a person clicks.
  Raising it costs nothing in money, but it would let one seller's script take
  capacity from the others. Revisit it if a seller integrates by API.

**Carrier webhook** (`k6-webhook-stress-after-*.txt`,
`bottleneck-webhook-queue.txt`, `dashboard-webhook-stress*.png`), with 2
runners, so 2 source IPs:

| step (total, from 2 IPs) | 1× 3/s | 2× 6/s | 3× 9/s | 4× 12/s | 6× 18/s | 8× 24/s |
|---|---|---|---|---|---|---|
| k6 p95, runner 1 / 2 | 112 / 74 ms | 66 / 51 ms | 82 / 85 ms | 88 / 72 ms | 66 / 67 ms | 89 / 79 ms |
| k6 failed (429), runner 1 / 2 | 0% / 0% | 0% / 0% | 0% / 0% | 13.2% / 13.6% | 42.9% / 42.9% | 54.9% / 54.6% |
| shiphub-queue removed per minute | ~180 | ~210 | ~210 | ~210 | ~210 | ~210 |

- **The ceiling is 3.5 webhook events/s processed, about 1.2× the busiest
  expected traffic.** That is the **api-worker's limit**: it removed a flat 210
  messages a minute at every step from 2× up, while the backlog grew past 2,500.
  Each message makes about 5 sequential Atlas round trips, and the worker
  handles 3 at a time.
- **The front door's limit is the webhook rate limit**, 300 a minute per source
  IP. Sends leveled off at about 650 a minute, 2 IPs at about 5/s, and 4xx
  (429) appeared from 06:16.
- Saturation in the busiest minute (06:20Z, 23.9/s arriving, `saturation-webhook-stress-after.txt`):
  - **tracking-worker CPU 94.5%**: it is the next part to saturate, on about 10.8/s of events
    past the rate limit;
  - api 62.8%, api-worker 51.1%, RDS 7.7% with 17 connections;
  - 0 5xx errors; shiphub-queue at 2,900 messages, oldest 305 s.
- No event was lost: the queue holds them, and the worker drains it after the
  burst.
- **Decision: raise `SHIPMENT_WEBHOOK_CONCURRENCY` from 3 to 10 the next time
  the api-worker is deployed.**
  - It's a free config change, with an expected ceiling of about 10 / 0.8 s =
    12/s. The api-worker's CPU was at 50% while doing 3.5/s, so going much past
    about 7/s also needs a second task or a bigger one.
  - *Price of a second api-worker task (0.25 vCPU, 0.5 GB):* about US$11/month in
    ap-southeast-2. Above about 10/s the tracking-worker (94.5% CPU) needs a second task too, at the same price.
  - *Price of fixing the cause instead:* move Atlas into ap-southeast-2. M10 is
    about US$58/month. Alternatively, make the five round trips one bulk write,
    which needs code and tests.
  - *What it costs to do nothing:* bursts above 3.5/s become delay, not loss.
    Tracking updates arrive minutes late, and the DLQ alarm stays quiet because
    nothing fails.
  - The change is not made today: one change per rerun, and the system is torn
    down afterwards.

## Limits of this test

- **Data size:**
  - 5 sellers. Each test creates 15 orders per seller (rates) and needs at
    least 20 Mock Express shipments (webhook).
  - Atlas keeps the orders between deploys, but RDS is new each deploy. So
    seeded orders are not usable in AWS, and the tests create their own
    through the admin `createOrder`.
  - Indexes and query plans at 5,000 orders say little about 5 million.
- **One region and one AZ path:** ap-southeast-2, one task per service, one
  load-generator subnet. No cross-region client latency was tested.
- **MongoDB Atlas M0 (free) is outside AWS and outside CloudWatch.** Its saturation is read from the Atlas metrics pages (screenshots, 1-minute granularity), not from `saturation.mjs`. About
  150 ms per round trip dominates rates and webhook processing. M0 has its own
  shared limits (ops/s, connections) that could not be watched here.
- **Free and burstable tiers:**
  - RDS `db.t4g.micro` (CPU credits reported no data: too short to drain);
  - no Redis in AWS, so the rate cache is off and every quote calls the mock
    carriers;
  - the mock carriers are ShipHub's own (`shiphub-carrier`). No real carrier
    was load tested.
- **Modest load (etiquette):** at most 30 VUs per runner and at most 2 runners.
  The stress test stopped at 8×. Nothing was scaled up for the test; the only
  change was the env var.
- **Rate limits shape the ceilings:** per seller (GraphQL), per IP (webhooks),
  per IP for failed logins. A different mix of callers gives different
  ceilings.
- **Local runs (laptop):** the local api runs under `nodemon`, and Docker
  Compose shares the laptop's CPU. Laptop numbers are only for "the tests
  work locally", not for capacity.

## Teardown

See the teardown section of `PR.md` (`13-teardown.txt`, `verify.sh nothing-left`).
`shiphub-queue` and `tracking-result-queue` exist outside the stack, so they
are drained or purged before the local workers are started again.
