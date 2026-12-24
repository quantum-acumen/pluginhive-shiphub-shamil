# Day 42: telemetry in AWS, automated post-deploy verification, three deliberate breaks

## Summary

ShipHub was deployed again from infrastructure code on 2026-12-23. It was
verified at four levels, broken three times on purpose, and torn down the
same day: the stack existed for **3 h 39 min**, from 09:04:56Z to 12:44:11Z.
`verify.sh nothing-left` prints PASS on every line. The Budget alert stays in
place, and it fired: month to date is US$4.33 against the US$1.00 budget, and
AWS sent the alert email (`budget.png`, `budget-alert-email.png`). The account ID is masked in all evidence (`<account>`).

- **Verification levels written first:** `deploy/verification-levels.md`
  (1 deploy status, 2 health, 3 the critical journey, 4 telemetry), each with
  how it can fail.
- **ADOT collector sidecar** in each of the six service tasks:
  - ADOT v0.52.0, pinned by digest (`deploy/otel/Dockerfile`);
  - `essential: false`, read-only root filesystem, 128 MiB;
  - config in Git (`deploy/otel/collector.yaml`), its own log group
    `/shiphub/otel-collector`.
  The app sends spans on `localhost:4318`, and the collector forwards them to
  X-Ray. The correlation ID is the searchable annotation
  `shiphub_correlation_id`.
- **`/metrics` to CloudWatch:**
  - EMF, namespace `ShipHub`, from an allow-list;
  - dimensions limited to `service`, `status`, `carrier` and `outcome`, never
    a route, user or ID;
  - about 21 metrics on the Day 42 run. With the healthy-task counts added
    after review: 33 on a healthy run, 60 worst case, about $0.11 for a lab
    day and $18.00/month worst case (`deploy/cloudwatch-metrics.md`);
  - `/metrics` still returns 404 through the ALB (level 2 `internal`).
- **Permissions on the task role,** not the execution role: the managed
  policy `shiphub-telemetry` grants X-Ray, plus `logs:PutLogEvents` on
  `/shiphub/metrics` only.
- **One dashboard as code** (`shiphub` in `infra/shiphub.yml`):
  - the front door;
  - CPU, memory and the ECS healthy-task count per service (changed after
    review, see below);
  - the business totals;
  - the queues and DLQs;
  - the alarms and the latest error lines.
- **`verify.sh all`** checks levels 1–4, prints the first failure and exits 1.
  Level 4 needs:
  - this run's correlation ID in all six log groups;
  - X-Ray segments from all six services;
  - CloudWatch data points for this run.
- **Three breaks with `break.sh`**, each with a fix and a green
  `verify.sh all` afterwards, plus how long the IAM changes took to apply.
- **Still works locally:** the journey, Jaeger and Prometheus
  (`local/`).

## Verification output (`15-post-deploy.txt`, `14-telemetry.txt`)

```
post-deploy verification of commit 5cf5526045af, 2026-12-23T10:22:23Z
PASS  level 1  services
PASS  level 2  targets
PASS  level 2  ready
PASS  level 2  internal
PASS  level 3  journey
PASS  level 4  telemetry
All levels passed (1 deploy status, 2 health, 3 critical journey, 4 telemetry).
```

```
== telemetry: logs
Log lines with correlationId day42-a3b61809-bce5-492c-b56d-fd3fd83e9b63, per log group:
  /shiphub/api                               52 lines
  /shiphub/api-worker                        21 lines
  /shiphub/tracking-api                      12 lines
  /shiphub/tracking-worker                   14 lines
  /shiphub/carrier                            3 lines
  /shiphub/carrier-worker                    12 lines
PASS  logs
== telemetry: traces
X-Ray: 33 trace(s) with annotation.shiphub_correlation_id = "day42-a3b61809-bce5-492c-b56d-fd3fd83e9b63"; segments per service:
  shiphub-api 34, shiphub-worker 7, shiphub-tracking 12, shiphub-tracking-worker 7, shiphub-carrier 3, shiphub-carrier-worker 12
PASS  traces
== telemetry: metrics
CloudWatch (namespace ShipHub): order created 1, label purchased 1, shipment delivered 1,
webhook sent by the carrier 7, webhook processed by the api-worker 7, `up` from all 6 services
PASS  metrics
```

### The telemetry checks are honest

Run after the green run, each of these **must** fail, and did
(`honesty-logs/`, `honesty-traces/`, `honesty-metrics/`):

| Check | Input | Result |
|---|---|---|
| logs | ID that never ran (`day42-never-ran`) | `FAIL logs: no log line for day42-never-ran in /shiphub/api, … /shiphub/carrier-worker` |
| traces | the same ID | `FAIL traces: no X-Ray segment from shiphub-api, … shiphub-carrier-worker` |
| metrics | window starting after the journey | `FAIL metrics: … order created, label purchased, shipment delivered, webhook sent by the carrier, webhook processed by the api-worker` (only the 6 `up` lines pass: the services are alive) |

The first runs also failed honestly, on real problems, before the fixes in
this PR (`first-run/`, `second-run/`; see "Problems found" below).

## One X-Ray trace

`xray-trace.png`: one carrier status update crossing the system:

carrier-worker `webhook.deliver` → api `POST /webhooks/carriers` (202) →
PostgreSQL → SQS → api-worker (`shiphub-queue process`) and tracking-worker
(`tracking-result-queue process`) → their databases.

![X-Ray trace](https://github.com/quantum-acumen/pluginhive-shiphub-shamil/blob/day-42/evidence/day-42/xray-trace.png?raw=true)

## The dashboard

`dashboard-1-front-door-services.png`, `dashboard-2-business-queues.png`,
`dashboard-3-queues-alarms-errors.png`:

![Dashboard: front door and services](https://github.com/quantum-acumen/pluginhive-shiphub-shamil/blob/day-42/evidence/day-42/dashboard-1-front-door-services.png?raw=true)
![Dashboard: business totals and queues](https://github.com/quantum-acumen/pluginhive-shiphub-shamil/blob/day-42/evidence/day-42/dashboard-2-business-queues.png?raw=true)
![Dashboard: queues, alarms, latest errors](https://github.com/quantum-acumen/pluginhive-shiphub-shamil/blob/day-42/evidence/day-42/dashboard-3-queues-alarms-errors.png?raw=true)

During the breaks: the error lines from break 1
(`dashboard-5-break1-errors.png`), and `shiphub-telemetry-missing` in ALARM
during break 3 (`dashboard-6-break3-alarm.png`).

These screenshots were taken before the review fix below. Their "Healthy
tasks" widget is the old one: ALB `HealthyHostCount` for the api and the
collector's `up` for the other five services.

## Review fix: the ECS healthy-task count for every service

**Review comment:** the dashboard showed ALB `HealthyHostCount` only for the
api; the other services used the collector's `up` metric, which is not the
ECS healthy-task count.

**Why it needed code:** AWS has no ready-made metric for a service's healthy
tasks:
- ALB `HealthyHostCount` exists only for a target group, and the api is the
  only service behind the ALB;
- `AWS/ECS` `LiveTaskCount` and Container Insights `RunningTaskCount` count
  tasks by lifecycle state, so a task failing its health check still counts
  until ECS replaces it;
- `up` only says that the collector could read its app's `/metrics`.

**The change** (commit `2812773`):
- **Lambda `shiphub-healthy-tasks`** (in `infra/shiphub.yml`, run every minute
  by an EventBridge schedule). For each of the six services it counts the
  tasks ECS reports as `healthStatus: HEALTHY` (every essential container
  passing its health check). It publishes `ShipHub/ECS` `HealthyTaskCount`
  and `DesiredTaskCount` per `ServiceName`; a missing service publishes 0
  healthy, so it shows as down, not as a gap.
- **Its permissions:** `ecs:DescribeServices` and `ecs:DescribeTasks` on the
  `shiphub` cluster only, `ecs:ListTasks` with the cluster as a condition, and
  `cloudwatch:PutMetricData` for the `ShipHub/ECS` namespace only.
- **The dashboard widget** "Healthy tasks per service (ECS health status)"
  shows the six healthy counts plus a red line, *tasks missing* (desired −
  healthy over all six services), which is 0 when everything is healthy.
  `up` stays in the `shiphub-telemetry-missing` alarm, which is what it
  measures; ALB `HealthyHostCount` stays in the
  `shiphub-api-no-healthy-target` alarm.
- **carrier-worker had no container health check,** so ECS reported its
  health as `UNKNOWN` and it could never count as healthy. It now checks its
  metrics port (9464), like the other workers, and `deploy:check` refuses a
  worker without a health check (new test, 29 in total).
- **Teardown proof:** `verify.sh nothing-left` also checks that no
  `shiphub-*` Lambda function or EventBridge rule is left.
- **Cost:** 12 custom metrics and one `PutMetricData` call a minute, about
  US$0.02 a day while the stack exists; the Lambda stays in the free tier.

**Checked offline:**
- `aws cloudformation validate-template` passes, and the dashboard JSON
  parses;
- the Lambda's code, run against stubbed ECS answers, counted a HEALTHY task
  and did not count an UNHEALTHY task or a task with no health check
  (`UNKNOWN`);
- `deploy:check` and its 29 tests pass;
- `nothing-left` prints PASS on the two new lines.

**Checked in AWS** (redeployed from commit `978c11f` on 2026-12-24, evidence
in `review-fix/`):
- `verify.sh all`: every level PASS (`review-fix/15-post-deploy.txt`);
- the Lambda's log, once a minute (`review-fix/healthy-tasks-lambda.txt`):

  ```
  02:31:01Z healthy/desired: api 1/1, api-worker 1/1, tracking-api 1/1, tracking-worker 1/1, carrier 1/1, carrier-worker 1/1
  ```
- **negative test:** the carrier-worker task was stopped with
  `aws ecs stop-task`. The count dropped and came back once ECS had started a
  new task and its health check passed (`review-fix/healthy-tasks-stop-one.txt`):

  ```
  02:41:01Z ... carrier 1/1, carrier-worker 1/1
  02:42:01Z ... carrier 1/1, carrier-worker 0/1
  02:43:01Z ... carrier 1/1, carrier-worker 1/1
  ```

The widget after the deploy (`dashboard-healthy-tasks.png`, account ID
masked):
- *tasks missing* is 0 before the services exist (nothing desired);
- it jumps to 6 when the six services are created and their first tasks are
  not yet healthy;
- it falls to 0 once all six are HEALTHY, and every service stays at 1. The
  six lines lie on top of each other at 1, so only the last one drawn,
  carrier-worker, is visible.

![Healthy tasks per service after the deploy](https://github.com/quantum-acumen/pluginhive-shiphub-shamil/blob/day-42/evidence/day-42/dashboard-healthy-tasks-widget.png?raw=true)

After the negative test (`dashboard-healthy-tasks-dip.png`): carrier-worker
dips to 0 and *tasks missing* rises to 1 for one data point, then both return.

![Healthy tasks per service with the stopped carrier-worker task](https://github.com/quantum-acumen/pluginhive-shiphub-shamil/blob/day-42/evidence/day-42/dashboard-healthy-tasks-dip-widget.png?raw=true)

The rest of the dashboard at the same time, all alarms OK:
`review-fix/dashboard-business-queues.png` and
`review-fix/dashboard-alarms-errors.png`.

Torn down the same day: `teardown.sh` took 278 s, and `verify.sh
nothing-left` printed PASS on every line, including the two new ones (no
`shiphub-*` Lambda function or EventBridge rule left)
(`review-fix/13-teardown.txt`, `review-fix/timings.log`).

## The three breaks and their failure messages

Run one at a time; each was followed by its fix and a green `verify.sh all`.
The prediction (`deploy/breaks.md`) was written before the run, and all
three matched it.

### 1. A task-role permission removed by hand

`sqs:SendMessage` was removed from `shiphub-api-task`. Levels 1–2 stayed green,
because readiness only needs `sqs:GetQueueAttributes`. CloudFormation drift
turned `MODIFIED`.

```
FAIL  level 3  journey    history served by the Tracking Service: not seen within 300s
denial: is not authorized to perform: sqs:sendmessage on resource: arn:aws:sqs:ap-southeast-2:<account>:tracking-result-queue because no identity-based policy allows the sqs:sendmessage action
```

Fix: the action was put back, drift is `IN_SYNC`, and all levels PASS.

### 2. A wrong config value that passes every health check

The api-worker was given `API_URL=http://api.shiphub.local:3001`; the api
listens on 3000. Before this PR, `deploy:check` accepted it. The rollout
COMPLETED and levels 1–2 stayed green. The shipment still reached DELIVERED,
but the seller was never told.

```
FAIL  level 3  journey    seller told DELIVERED live (Socket.IO): not seen within 300s
{"level":"error","service":"shiphub-worker","message":"[SocketNotify] Error reaching shiphub-api: fetch failed","correlationId":"day42-6e26c47f-d239-416d-9965-bd7adddbc215"}
```

Fix: back to revision 5; revision 6 is deregistered. Prevention:
`deploy:check` now requires exactly `http://api.shiphub.local:3000`, with a
test.

### 3. The collector's permission to send removed

`shiphub-telemetry` was detached from `shiphub-api-task`. The api kept serving:
level 3 passed, so a broken collector lost data but no orders.

```
FAIL  level 4  telemetry  traces: no X-Ray segment from shiphub-api for day42-3e2f886f-bb14-4e3b-855f-497b5adac717
denial: is not authorized to perform: logs:PutLogEvents on resource: arn:aws:logs:ap-southeast-2:<account>:log-group:/shiphub/metrics:log-stream:shiphub-api because no identity-based policy allows the logs:PutLogEvents action
ALARM  shiphub-telemetry-missing  Threshold Crossed: 3 datapoints [5.0, 5.0, 5.0] were less than the threshold (6.0).
```

Fix: the policy was attached again, all levels PASS, and the alarm was OK at
12:22:31.

### How long the IAM changes took to apply

Each figure is measured from the IAM call to the first application call that
saw the change, so it is an upper bound:

| Change | Result |
|---|---|
| remove `sqs:SendMessage` | already denied at the first publish, +213 s |
| put it back | the first publish at +212.2 s was **still denied**; the next one, 0.2 s later, was allowed |
| detach `shiphub-telemetry` | first denied export at +38.2 s |
| attach it again | no denial after the collector's next exports; alarm OK within 3 minutes |

## Problems found and fixed on the day

1. **The template duplicated two DLQ alarms** that already exist outside the
   stack, so creating the stack failed. It now reuses them.
2. **X-Ray stored the annotation as `shiphub.correlation_id`**, which no filter
   can search: level 4 found 0 traces. The collector now copies it to
   `shiphub_correlation_id` and indexes that. Worker segments are matched by
   `otel.resource.service.name`.
3. **The webhook-processing histogram arrives as a running total.** Level 4
   summed it (21 for 7 webhooks) and would have passed in any later window.
   It now counts only the increase.
4. **The local Compose workers consumed the AWS run's SQS messages**, because
   they share the queues; the shipment stuck before DELIVERED. They are stopped
   during AWS runs. Separate queues per environment are a known gap.
5. **Script fixes:**
   - output streams line by line instead of buffering;
   - `config-fix` waits for the rollout to complete;
   - the teardown prompt is visible.

All of them are in the runbook, with the evidence kept (`first-run/`,
`second-run/`, `break-2/fixed-too-early/`).

## Evidence (`evidence/day-42/`)

| Requirement | File |
|---|---|
| Stack from infrastructure code | `stack.png` |
| Images and migrations | `03-ecr.txt`, `04-migrate.txt` |
| Verification levels 1–4 | `05`–`09`, `14-telemetry.txt`, `15-post-deploy.txt` |
| Honesty runs | `honesty-logs/`, `honesty-traces/`, `honesty-metrics/` |
| X-Ray trace | `xray-trace.png`, `xray-trace-tracking-query.png` |
| Dashboard | `dashboard-1`…`dashboard-6` (before the review fix) |
| Healthy-task count per service (review fix) | `infra/shiphub.yml` (`HealthyTasks*`, dashboard), `deploy/cloudwatch-metrics.md`, `dashboard-healthy-tasks*.png`, `review-fix/` |
| Alarms | `alarms.png`, `dashboard-6-break3-alarm.png` |
| Breaks: output, fix, timing | `break-1/`, `break-2/`, `break-3/` |
| Same-day teardown | `13-teardown.txt`, `timings.log`, `stack-deleted-same-day.png` (created 14:34:56, deleted 18:12:28 IST; drift `IN_SYNC`) |
| Budget alert kept and working | `budget.png` (US$4.33 used of the US$1.00 monthly budget), `budget-alert-email.png` (the email AWS sent when a day passed $1) |
| Local Jaeger and Prometheus | `local/journey.txt`, `local/jaeger-prometheus.txt` |
| Runbook | `runbook.md` |

## How to check

```sh
npm run lint
npm run deploy:check && npm run deploy:check:test   # plan check + 29 tests (telemetry checker included)
(cd shiphub-api && npm test); (cd shiphub-tracking && npm test); (cd shiphub-carrier && npm test)
```

## Known gaps

- The local Compose stack and AWS share the SQS queues.
- A failed booking publish is logged and dropped, with no retry (an outbox
  would fix it).
- `handleTrackingWebhook` maps every error to 400 (from Day 41).
