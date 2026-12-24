# Day 43: load tests from inside AWS, one bottleneck fixed, the stress ceiling

## Summary

ShipHub was deployed again from infrastructure code on 2026-12-24, with the AWS
Budget alert kept. It was verified at all four Day 42 levels before any load
(`15-post-deploy.txt`: all PASS). Then it was load tested from **inside AWS**:
k6 ran as a Fargate task in ap-southeast-2, in the same region and VPC,
through the public ALB.

**No AWS number in this PR comes from the laptop.** The account ID is masked
as `<account>`. The full write-up is `evidence/day-43/runbook.md`.

- **Targets first** (`loadtest/targets.md`): rates 2/s busiest, p95 < 800 ms,
  p99 < 1,500 ms, failures < 1%. Carrier webhook 3/s busiest, p95 < 300 ms,
  p99 < 800 ms, failures < 0.5%. Each comes with its reasoning.
- **Two k6 tests:**
  - both open-model (`constant-arrival-rate` / `ramping-arrival-rate`), with
    smoke, load, stress and spike profiles. Each has thresholds on p95, p99
    and failures, so each passes or fails by itself;
  - `loadtest/rates.js`: logged-in sellers with real carrier accounts. Pending
    orders are created in setup the way the admin creates them. Unserviceable
    pincodes are probed and skipped;
  - `loadtest/webhook.js`: events for real Mock Express shipments, signed
    exactly like the carrier signs them (`sha256=HMAC(secret, "<ts>.<raw body>")`).
- **Runner** (`deploy/scripts/loadtest.sh`, `loadtest/Dockerfile`,
  `loadtest/task-definition.json`):
  - pinned k6 2.4.0 image, tagged by the test's own commit; 1–4 runners;
  - passwords and the webhook secret come from SSM as task secrets, never
    from code, logs or this PR;
  - saves the masked k6 output, then the saturation of every part in the
    busiest minute (`deploy/scripts/saturation.mjs`).
- **Trace analysis:** `deploy/scripts/xray-slowest.mjs` prints each span's own
  time in the slowest traces of a run.
- **Fix found on the way:** the auth limiter counted successful token
  refreshes, which locked k6 out. It now counts only failures
  (`skipSuccessfulRequests`, with a test).

## Baselines (from Fargate in ap-southeast-2)

| test / profile | requests | throughput | p50 | p95 | p99 | failed | result |
|---|---|---|---|---|---|---|---|
| rates smoke | 31 | 0.98/s | 171 ms | 204 ms | 242 ms | 0% | PASS |
| webhook smoke | 45 | 1.20/s | 17 ms | 59 ms | 86 ms | 0% | PASS |
| **rates load** | 695 | 1.69/s | 168 ms | 239 ms | 259 ms | 0% | PASS |
| **webhook load (before)** | 1,042 | 2.60/s | 16 ms | 54 ms | 117 ms | 0% | PASS |

### Saturation in the busiest minute (CloudWatch)

| | rates load, 05:11Z, 2.17/s | webhook load before, 05:23Z, 3.03/s |
|---|---|---|
| ALB target p95 / p99, 5xx | 314 / 346 ms, 0 | 52 / 103 ms, 0 |
| api CPU / memory | 32.7% / 16.3% | 9.0% / 17.1% |
| api-worker | 12.1% / 24.2% | 18.8% / 28.1% |
| tracking-api | 12.6% / 17.6% | 12.3% / 17.6% |
| tracking-worker | 10.6% / 17.4% | 20.5% / 21.3% |
| carrier | 18.2% / 19.7% | 14.5% / 19.9% |
| carrier-worker | 13.8% / 18.6% | 9.1% / 21.9% |
| RDS CPU, connections | 4.2%, 3 | 4.8%, 5 |
| **SQS shiphub-queue depth, oldest** | 0, 0 s | **212, 76 s (peak 852, 12.8 min)** |
| SQS tracking-result-queue | 0, 0 s | 0, 0 s |

MongoDB Atlas is outside CloudWatch; this is noted in every saturation file.

## What failed first, then what was slow

Neither test failed at the front door: 0 5xx errors, 0 k6 failures. The failure
was **behind the 202**. `shiphub-queue` (webhooks to the api-worker) received
180 events a minute and removed 47 a minute, with exactly 3 messages in flight.

- **Saturated resource:** the api-worker's 3 concurrent message slots
  (`SHIPMENT_WEBHOOK_CONCURRENCY=3`). Its CPU stayed under 20%, so it was
  waiting, not working.
- **Slowest traces:** 3.8 s per message in the api-worker logs (p50 3,820 ms,
  p95 3,932 ms).
- **A span's own time:** `projection order_status_view` lasted 3,530 ms, and
  3,000 ms of that had no child span. That is `PROJECTION_DELAY_MS=3000`, a
  delay the Day 38 debug exercise left switched on.

**Hypothesis:** the api-worker is capped at 3 / 3.8 s = 0.78 messages/s by a
3 s sleep. Without it, each message takes about 0.85 s, so the ceiling is
about 3.5/s and there is no backlog at 3/s.

**One change:** commit `4f6f356` sets `PROJECTION_DELAY_MS` from 3000 to 0 in
the api, api-worker, api-migrate and api-demo-seed task definitions. It is
config only: the images stayed at `ac859f6`. Rolled out with
`deploy.sh all` and `verify.sh all`, all PASS.

## Before / after: the same test (`webhook load`, 3/s, from Fargate)

| | before (`k6-webhook-load-before.txt`) | after (`k6-webhook-load-after.txt`) |
|---|---|---|
| k6 requests, failed | 1,042, 0% | 1,042, 0% |
| k6 p50 / p95 / p99 | 16 / 54 / 117 ms | 22 / 83 / 132 ms |
| k6 result | PASS | PASS |
| shiphub-queue removed per minute | 46–48 (flat) | 179–181, as many as arrive |
| messages waiting: busiest minute / peak | 212 / 852 | 0 / 0 |
| oldest message | up to 12.8 min | 0 s |
| api-worker time per message, p50 / p95 / p99 | 3,820 / 3,932 / 4,125 ms | 798 / 1,016 / 1,191 ms |
| webhook in to worker done (X-Ray), p50 / p95 | 614 s / 736 s | 0.83 s / 1.13 s |
| api-worker CPU (max) | 18.8% | 50.4% |

The k6 latency barely moved, as expected, because the api answers 202 before
the work is done. The gain is in the worker. While the before backlog drained
on the new task definition, the worker removed **212 a minute (3.5/s), the
ceiling the hypothesis predicted.** The change is kept.

**One trace from each side** (Atlas calls shown once; each is recorded by both
Mongoose and the driver):

```
before  trace 1-fbe08603-35861d68cefef801ad318cac   (xray-webhook-load-before.txt)
  start  length  span
      0    3862  shiphub-queue process
     10     152  MongoDB Atlas query
    161     152  MongoDB Atlas query
    313    3530  projection order_status_view   <- 3,000 ms with no child span: the sleep
   3313     173  MongoDB Atlas query
   3487     181  MongoDB Atlas query
   3667     176  MongoDB Atlas query
   3848      13  SQS

after   trace 1-8566128f-757021475300c346869f0d41   (xray-webhook-load-after.txt)
      0     796  shiphub-queue process
     10     154  MongoDB Atlas query
    165     153  MongoDB Atlas query
    319     467  projection order_status_view
    319     153  MongoDB Atlas query
    473     155  MongoDB Atlas query
    628     157  MongoDB Atlas query
    789       8  SQS
```

Dashboards: `dashboard-webhook-load-before*.png` shows the queue climbing.
`dashboard-webhook-load-after*.png` shows the 852 peak draining, then 0
waiting at a flat 3/s.

**Rates was looked at and not changed.** Its slowest traces spend about 152 ms
on one Atlas round trip (`xray-rates-load-before.txt`), but nothing there was
saturated (api CPU 33%, RDS 4%), and p95 is 239 ms against an 800 ms target. A
cache for that lookup was written and then reverted before it was deployed
(`137543d`): one change per rerun.

## Stress after the fix: the ceiling, whose limit, the decision

The arrival rate steps through 1×, 2×, 3×, 4×, 6× and 8× the target, for 100 s
each.

**Rates** (`k6-rates-stress-after.txt`, `saturation-rates-stress-after.txt`,
`dashboard-rates-stress*.png`):

| step | 1× 2/s | 2× 4/s | 3× 6/s | 4× 8/s | 6× 12/s | 8× 16/s |
|---|---|---|---|---|---|---|
| p95 | 230 ms | 229 ms | 249 ms | 253 ms | 298 ms | 336 ms |
| p99 | 325 ms | 307 ms | 293 ms | 402 ms | 464 ms | 688 ms |
| failed | 0% | 0% | 0% | 0.21% | 27.14% | 42.23% |

- **Ceiling: about 9.5 rates/s, about 5× the busiest expected traffic.**
- **Whose limit:** ShipHub's own GraphQL rate limit, 120 a minute per seller ×
  5 sellers = 10/s. Every failure was a 429, and there were 0 5xx errors.
- Saturation at 16.65/s: api CPU 47.9%, carrier 48.1%, RDS 6.1%. The servers
  had headroom left.
- **Decision: keep the limit.** It protects sellers from each other and grows
  with the number of sellers. Raising it costs nothing in money but removes
  that protection.

**Carrier webhook** (`k6-webhook-stress-after-*.txt`,
`bottleneck-webhook-queue.txt`, `dashboard-webhook-stress*.png`), 2 runners:

| step (total, from 2 IPs) | 1× 3/s | 2× 6/s | 3× 9/s | 4× 12/s | 6× 18/s | 8× 24/s |
|---|---|---|---|---|---|---|
| k6 p95, runner 1 / 2 | 112 / 74 ms | 66 / 51 ms | 82 / 85 ms | 88 / 72 ms | 66 / 67 ms | 89 / 79 ms |
| k6 failed (429), runner 1 / 2 | 0% / 0% | 0% / 0% | 0% / 0% | 13.2% / 13.6% | 42.9% / 42.9% | 54.9% / 54.6% |
| shiphub-queue removed per minute | ~180 | ~210 | ~210 | ~210 | ~210 | ~210 |

- **Ceiling: 3.5 events/s processed, about 1.2× the busiest expected traffic.**
- **Whose limit:** the api-worker. It removed a flat 210 messages a minute at
  every step from 2× up, while the queue grew past 2,500. That is 3 at a time
  × about 0.8 s each, mostly five sequential Atlas round trips.
- The front door's own limit is the webhook rate limit, 300 a minute per IP.
  Sends leveled off at about 650 a minute from 2 IPs, and 429s started at
  06:16.
- Saturation in the busiest minute (06:20Z, 23.9/s arriving, `saturation-webhook-stress-after.txt`):
  - **tracking-worker CPU 94.5%**: it is the next part to saturate, on about 10.8/s of events
    past the rate limit;
  - api 62.8%, api-worker 51.1%, RDS 7.7% with 17 connections;
  - 0 5xx errors; shiphub-queue at 2,900 messages, oldest 305 s.
- No event was lost: the queue drained after the run.
- **Decision: raise `SHIPMENT_WEBHOOK_CONCURRENCY` from 3 to 10 at the next
  api-worker deploy.**
  - The price is nothing in money. The expected ceiling is about 12/s, but CPU
    was 50% at 3.5/s, so going past about 7/s also needs a second task.
  - *A second api-worker task (0.25 vCPU, 0.5 GB):* about US$11/month. Above about 10/s the tracking-worker (94.5% CPU) needs a second task too, at the same price.
  - *Removing the cause:* Atlas M10 in ap-southeast-2, about US$58/month, or
    one bulk write instead of five round trips, which needs code and tests.
  - *Doing nothing:* bursts above 3.5/s arrive late but are not lost.
  - Not done today: one change per rerun.

## Runbook and limits

`evidence/day-43/runbook.md` covers:

- what was measured;
- what changed;
- what was decided not to change and why;
- the limits of the test: data size (5 sellers, test-created orders), one
  region, Atlas M0 outside AWS and CloudWatch, the free tiers (RDS micro, no
  Redis, ShipHub's own mock carriers), and modest load.

## Teardown

Pending: added after the teardown, the same day (`13-teardown.txt`, `verify.sh nothing-left`).

## Before this PR: local stack, tests, CI

- `npx eslint .` passes in shiphub-api, shiphub-tracking and shiphub-carrier.
- Tests pass: api 221 (220 pass, 0 fail), tracking 57 (52 pass, 0 fail), carrier 45 (45 pass, 0 fail).
- `npm run deploy:check` passes (offline plan check, the same one CI runs).
- The k6 tests against the local stack (laptop) are in `local-checks.txt`. They are run after the
  teardown, because the local workers share the SQS queues with AWS.

## Commits

- `f2d850b` fix(auth): count only failed auth attempts in the auth rate limit
- `ac859f6` feat(loadtest): k6 rates and carrier webhook tests, run from Fargate in the same region (the deployed system commit)
- `6ba8f17`, `fd109c1`, `a6c941f`, `aa716c4` fix(loadtest): the runner and the test setup, found on the first AWS runs
- `8043610` perf(rates): order-item cache, then `137543d` reverts it before it is deployed: not measured, so not kept (reason in the commit)
- `4f6f356` fix(deploy): turn off the Day 38 projection delay, **the one change**, with the hypothesis in the message
- `a134ffd` fix(loadtest): read the k6 log through stdin, so a long stress log is saved
