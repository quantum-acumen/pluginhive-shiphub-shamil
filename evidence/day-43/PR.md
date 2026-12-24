# Day 43: load tests from inside AWS, one bottleneck fixed, the stress ceiling

## After review (2026-12-24)

| Review point | What was done | Evidence |
|---|---|---|
| 1. Atlas saturation with the PostgreSQL metrics | Atlas metrics (opcounters, connections, network, 1-minute granularity) for every busiest minute, next to RDS, in the saturation tables below. Atlas was never saturated: at most about 22 ops/s against the M0 limit of 100, and at most 18 connections against 500. Its cost is distance, not load. | `atlas-baselines-0500-0530.png`, `atlas-webhook-before-same.png`, `atlas-webhook-after-same.png`, `atlas-webhook-stress.png` |
| 2. Before/after on exactly the same data | `webhook.js` now uses exactly 20 shipments, the first by reference, and logs a fingerprint of that set (`d068b2c`). Both reruns used **dataset `3606b5e5c649`**, the same script, rate (3/s) and Fargate runner. "Before" is api-worker revision 8 (3 s delay), restored with `deploy.sh rollback api-worker 8`; "after" is revision 9. | `k6-webhook-load-before-same.txt`, `k6-webhook-load-after-same.txt`, `bottleneck-webhook-same-data.txt`, `xray-webhook-load-*-same.txt` |
| 3. Teardown | Done the same day, after the Day 44 drills on the same stack (agreed with the reviewer). `verify.sh nothing-left` passed on all 14 lines at 07:43:31Z. | `13-teardown.txt`, `13-nothing-left.txt`, `13-stacks-deleted.png` |
| 4. Local app, load tests, tests, CI | Lint, all three test suites and `deploy:check` pass. Both rates profiles pass against the local stack (laptop). The webhook test runs locally after the teardown, because the local api publishes to the same SQS queues. | `local-checks.txt`, `local-k6-*.txt` |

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
| **MongoDB Atlas primary: opcounters, connections** (Atlas metrics, `atlas-baselines-0500-0530.png`) | about 2 ops/s, 11 | about 2–3 ops/s, 13 |

MongoDB Atlas is outside CloudWatch, so its numbers come from the Atlas metrics pages at 1-minute granularity. M0 limits: 100 ops/s, 500 connections. Atlas was not saturated in any run: the most was about 22 ops/s and 18 connections, after the fix (`atlas-webhook-after-same.png`). In the stress test the backlog drained at about 10–15 ops/s (`atlas-webhook-stress.png`).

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

## Before / after on the same data (review point 2): the comparison

The same 20 shipments (dataset `3606b5e5c649`), script, rate (3/s) and runner (Fargate in ap-southeast-2).
The one difference is the api-worker task definition: revision 8 (`PROJECTION_DELAY_MS=3000`) and revision 9 (`0`),
the same image `ac859f6`.

| webhook load, 3/s | before-same (rev 8) | after-same (rev 9) |
|---|---|---|
| k6 requests, failed, result | 1,042, 0%, PASS | 1,042, 0%, PASS |
| k6 p50 / p95 / p99 | 20 / 55 / 110 ms | 19 / 58 / 115 ms |
| shiphub-queue removed per minute | 45–47 (flat) | 179–180, as many as arrive |
| messages waiting: busiest minute / peak | 82 / 737 | 1 / 3 |
| oldest message | rising to 487 s | at most 2 s |
| api-worker time per message, p50 / p95 / p99 | 3,808 / 4,072 / 4,540 ms | 886 / 1,213 / 1,523 ms |
| webhook in to worker done (X-Ray), p50 / p95 | 423 s / 480 s | 1.0 s / 1.9 s |
| api-worker CPU (max) | 31.6% | 58.3% |
| Atlas primary opcounters (Atlas metrics) | about 2–3 ops/s | about 10–22 ops/s |
| Atlas connections | 17–18 | 18 |
| RDS CPU, connections | 4.9%, 7 | 5.6%, 7 |

One trace from each side (`xray-webhook-load-before-same.txt`, `xray-webhook-load-after-same.txt`):

```
before-same  trace 1-3dff9afb-7f744745e59e7d4ee68f04f8 (revision 8)
  start  length  span
      0    3808  shiphub-queue process
     22     153  MongoDB Atlas query
    175     152  MongoDB Atlas query
    327    3465  projection order_status_view   <- 3,000 ms with no child span: the sleep
   3327     154  MongoDB Atlas query
   3481     154  MongoDB Atlas query
   3636     156  MongoDB Atlas query
   3802       6  SQS

after-same   trace 1-a4bd132d-677b7ab2df661639391ad502 (revision 9)
      0     902  shiphub-queue process
     19     174  MongoDB Atlas query
    193     175  MongoDB Atlas query
    368     529  projection order_status_view
    368     174  MongoDB Atlas query
    543     174  MongoDB Atlas query
    718     178  MongoDB Atlas query
```

Dashboards: `dashboard-webhook-load-before-same*.png` (the queue climbing), `dashboard-webhook-load-after-same*.png` (0 waiting).
The result is the same as in the first pair below, which used 20 and 21 shipments: the fix holds on identical data.

## First before / after pair (20 and 21 shipments, kept for the record)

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

The stack was kept for the Day 44 drills (agreed with the reviewer) and torn down once, the same day: `./deploy/scripts/teardown.sh --yes` took **307 s** (07:38:22Z to 07:43:29Z). It deleted the services, the tasks, the task definitions, the `shiphub-observability` stack, the `shiphub` stack and the SecureString parameters. The `shiphub` stack was deleted at 07:43:05Z. `verify.sh nothing-left` passed on all 14 lines at 07:43:31Z: both stacks deleted, and 0 clusters, tasks, load balancers, RDS instances, NAT gateways, Elastic IPs, public network interfaces, `shiphub-*` ECR repositories, Lambdas and EventBridge rules, plus no Cloud Map namespace and no `/shiphub/prod` parameters (`13-teardown.txt`, `13-nothing-left.txt`, copied from `evidence/day-44/`). Kept on purpose, and not billed by the hour: `shiphub-alarms`, the SQS queues and the labels bucket. The services went first, so the no-task alarms could reach ALARM before their stack was deleted, as `docs/RECIPES.md#tear-down` says. The stack existed for **4 h 4 min**: created 03:37:22Z, deleted 07:41:17Z (CloudFormation's Created and Deleted times; `13-stacks-deleted.png`, with the account ID blacked out).

## Before this PR: local stack, tests, CI

All of it is in `local-checks.txt`:

- Lint passes in shiphub-api, shiphub-tracking and shiphub-carrier.
- Tests: api 221 (220 pass, 0 fail), tracking 57 (52 pass, 0 fail), carrier 45 (all pass).
- `npm run deploy:check` passes.
- The app runs locally.
- k6 against the local stack (**laptop** numbers):
  - rates smoke: 120 requests, p95 59 ms, 0% failed, PASS;
  - rates load: 334 requests, p50 34 ms, p95 74 ms, p99 114 ms, 0% failed, PASS;
  - webhook: run against the local stack after the AWS teardown, because the local api publishes to the same SQS queues the AWS api-worker reads; the result is added to this PR.
- CI on this PR: see the Checks tab (`ci.yml`: lint, the three test suites, `deploy:check`).

## Commits

- `f2d850b` fix(auth): count only failed auth attempts in the auth rate limit
- `ac859f6` feat(loadtest): k6 rates and carrier webhook tests, run from Fargate in the same region (the deployed system commit)
- `6ba8f17`, `fd109c1`, `a6c941f`, `aa716c4` fix(loadtest): the runner and the test setup, found on the first AWS runs
- `8043610` perf(rates): order-item cache, then `137543d` reverts it before it is deployed: not measured, so not kept (reason in the commit)
- `4f6f356` fix(deploy): turn off the Day 38 projection delay, **the one change**, with the hypothesis in the message
- `a134ffd` fix(loadtest): read the k6 log through stdin, so a long stress log is saved
- `d068b2c` fix(loadtest): webhook test uses exactly the same 20 shipments on every run (review point 2)
- `16ba34c` fix(loadtest): make loadtest.sh executable in Git
