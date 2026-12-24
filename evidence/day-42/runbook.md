# Runbook: ShipHub telemetry and post-deploy verification (Day 42)

Deployed from infrastructure code on 2026-12-23, verified, broken three times
on purpose, and torn down the same day. The stack existed for **3 h 39 min**:
created empty at 09:04:56Z by a failed first attempt (P1), its resources
created from 09:13:00Z, and deletion completed at 12:44:11Z. Times are UTC. The account ID is
masked everywhere as `<account>`.

What Day 42 adds to Day 41:

- An **ADOT collector sidecar** in each of the six service tasks
  (`deploy/otel/`). It uses ADOT v0.52.0 pinned by digest, is not essential,
  keeps its config in Git and writes its own logs to `/shiphub/otel-collector`.
  The app sends spans to it on localhost, and the collector forwards them to
  X-Ray. The correlation ID becomes the searchable annotation
  `shiphub_correlation_id`.
- **`/metrics` to CloudWatch** (namespace `ShipHub`, EMF). The list is short
  and the dimensions are limited to service, status, carrier and outcome
  (`deploy/cloudwatch-metrics.md`, with the costs). `/metrics` is still
  unreachable from outside: level 2 `internal` checks it.
- **The permissions** sit on the **task role**, in one managed policy,
  `shiphub-telemetry`: X-Ray, plus `logs:PutLogEvents` on `/shiphub/metrics`
  only.
- **One dashboard as code** (`shiphub` in `infra/shiphub.yml`): the front door,
  each service's CPU, memory and healthy tasks, the business totals, the
  queues and DLQs, the alarms and the latest error lines.
  - *Changed after review:* the healthy-task widget showed ALB
    `HealthyHostCount` for the api and the collector's `up` for the other
    services, and `up` is not a task count. The stack's `shiphub-healthy-tasks`
    Lambda now publishes, every minute, the number of tasks ECS reports
    HEALTHY and the desired count per service (`ShipHub/ECS`). The widget
    shows all six, plus *tasks missing*. carrier-worker gained the container
    health check it lacked, without which ECS reports `UNKNOWN`
    (`deploy/cloudwatch-metrics.md`, "Healthy tasks per service").
    Checked in AWS on 2026-12-24: all six at `1/1`; with the carrier-worker
    task stopped, `0/1` for one minute, then `1/1` again
    (`review-fix/healthy-tasks-*.txt`, `dashboard-healthy-tasks*.png`).
- **`verify.sh all`** checks levels 1–4 (`deploy/verification-levels.md`). It
  prints the first failure and exits 1.
- **`break.sh`** runs the three deliberate failures and their fixes
  (`deploy/breaks.md`).

## Command order

All commands run from the repo root, in one terminal:

```sh
export AWS_REGION=ap-southeast-2 EVIDENCE=$PWD/evidence/day-42
# 1. secrets: Day 41 guide step 12 (11 SecureStrings; nothing printed)
# 2. stack (about 7 min; billing starts)
LABELS_BUCKET=$(aws s3api list-buckets --query "Buckets[?starts_with(Name,'shiphub-shipment-labels')].Name | [0]" --output text)
aws cloudformation deploy --stack-name shiphub --template-file infra/shiphub.yml \
  --capabilities CAPABILITY_NAMED_IAM --tags Project=shiphub \
  --parameter-overrides LabelsBucketName=$LABELS_BUCKET WebOrigin=https://shiphub-web.invalid
# 3. deploy (7 images now, including shiphub-otel-collector)
./deploy/scripts/deploy.sh all && ./deploy/scripts/deploy.sh seed
# 4. verify levels 1-4; stops at the first failure
./deploy/scripts/verify.sh all
# 5. honesty: each must FAIL (see below)
# 6. breaks, one at a time, each followed by its fix
./deploy/scripts/break.sh permission  && ./deploy/scripts/break.sh permission-fix
./deploy/scripts/break.sh config      && ./deploy/scripts/break.sh config-fix
./deploy/scripts/break.sh telemetry   && ./deploy/scripts/break.sh telemetry-fix
# 7. same-day teardown
./deploy/scripts/verify.sh age && ./deploy/scripts/teardown.sh && ./deploy/scripts/verify.sh nothing-left
```

Before running anything against AWS, **stop the local Compose workers**
(problem P4 below):

```sh
docker stop shiphub-shiphub-worker-1 shiphub-tracking-worker-1 shiphub-shiphub-carrier-worker-1
```

If the repo has moved past the deployed commit (docs or scripts only), pin it.
Level 1 compares every image with `GIT_SHA`:
`export GIT_SHA=$(git rev-parse <deployed commit>)`.

## Timings (`timings.log`)

| Step | Duration |
|---|---|
| Stack create (09:13:00 to 09:19:48; an earlier attempt failed validation, see P1) | 6 min 48 s |
| `deploy.sh build`, first time (7 images) | 364 s |
| `deploy.sh build` again, collector change only (cached layers) | 132 s |
| `deploy.sh migrate` / `services` / `seed` | 193 s / 206 s / 64 s |
| `verify.sh all` when green | about 4 min (journey 54 s, telemetry 29–35 s) |
| Each break, from start to its result | 9–12 min (the journey waits 300 s before it fails) |
| Each fix, including a green `verify.sh all` | 3.5–7 min |
| `teardown.sh` | 252 s |

## Verification results (`15-post-deploy.txt`, `14-telemetry.txt`)

The final green run used commit `5cf5526`, correlation ID
`day42-a3b61809-bce5-492c-b56d-fd3fd83e9b63`:

```
PASS  level 1  services
PASS  level 2  targets
PASS  level 2  ready
PASS  level 2  internal
PASS  level 3  journey
PASS  level 4  telemetry
```

Level 4 found this run in all three signals:

| Signal | Found |
|---|---|
| Logs (Logs Insights, 6 groups) | api 52, api-worker 21, tracking-api 12, tracking-worker 14, carrier 3, carrier-worker 12 lines |
| X-Ray (`annotation.shiphub_correlation_id`) | 33 traces; segments: api 34, worker 7, tracking 12, tracking-worker 7, carrier 3, carrier-worker 12 |
| CloudWatch (`ShipHub`, since the run) | 1 order, 1 label, 1 delivered, 7 webhooks sent, 7 processed, `up` from all 6 |

### Honesty: the checks can fail (`honesty-*/14-telemetry.txt`)

A check that cannot fail proves nothing. Each of these was run after the
green run and **must print FAIL**:

| Check | Input | Result |
|---|---|---|
| logs | an ID that never ran, `day42-never-ran` | FAIL: no log line in any of the 6 groups |
| traces | the same ID | FAIL: no X-Ray segment from any of the 6 services |
| metrics | the real ID, window starting **after** the journey | FAIL: the 5 business numbers are 0; only the 6 `up` lines pass, because the services are alive |

The unit tests (`deploy/scripts/telemetry-check.test.mjs`, 9 tests) also
prove the logic: empty input fails, one silent service is named, a running
total that does not grow is missing, and points before the window do not count.

## The three breaks (`break-1/`, `break-2/`, `break-3/`)

Each break ran on its own and was followed by its fix and a green
`verify.sh all`. The prediction (`deploy/breaks.md`) was written before the
run; all three matched it.

| | 1. Task-role permission removed by hand | 2. Wrong config that passes health checks | 3. Collector's permission to send removed |
|---|---|---|---|
| Change | `sqs:SendMessage` removed from inline policy `shiphub-api` on `shiphub-api-task` | api-worker revision 6 with `API_URL=http://api.shiphub.local:3001` (the api is on 3000) | managed policy `shiphub-telemetry` detached from `shiphub-api-task` |
| Still green | levels 1–2 (readiness checks `sqs:GetQueueAttributes`, still allowed); the label is still sold | rollout COMPLETED; levels 1–2; `deploy:check` (it accepted any port) | levels 1–3: orders, labels and deliveries kept working |
| First red | **level 3**: `history served by the Tracking Service: not seen within 300s` | **level 3**: `seller told DELIVERED live (Socket.IO): not seen within 300s` | **level 4**: `traces: no X-Ray segment from shiphub-api` |
| Exact message | `is not authorized to perform: sqs:sendmessage on resource: arn:aws:sqs:ap-southeast-2:<account>:tracking-result-queue because no identity-based policy allows the sqs:sendmessage action` | `[SocketNotify] Error reaching shiphub-api: fetch failed` (api-worker, with the run's correlation ID) | `is not authorized to perform: logs:PutLogEvents on resource: arn:aws:logs:ap-southeast-2:<account>:log-group:/shiphub/metrics:log-stream:shiphub-api …` |
| Other signals | CloudFormation drift `MODIFIED` (`/Policies/0/PolicyDocument`); dashboard error lines `Webhook delivery failed` and `Unexpected 500 Internal Server Error` | dashboard error lines; the journey's events reach DELIVERED, but "live updates: none" | alarm `shiphub-telemetry-missing` in ALARM at 12:12:31: `3 datapoints [5.0, 5.0, 5.0] were less than the threshold (6.0)` |
| Fix | `break.sh permission-fix`: action put back, drift `IN_SYNC`, all PASS | `break.sh config-fix`: back to revision 5, revision 6 deregistered, all PASS | `break.sh telemetry-fix`: policy attached, all PASS, alarm OK at 12:22:31 |
| Prevention | the role changes only through `infra/shiphub.yml`; run drift detection before a deploy | **done:** `deploy:check` now requires exactly `http://api.shiphub.local:3000` (`f5d28cc`) | the alarm and level 4 run on every deploy |

### How long the IAM changes took to apply

IAM is eventually consistent. `break.sh` notes the moment of the IAM call and
reads the first call that saw the change in the logs. Only calls the
application actually made can be measured, so each figure is an upper bound:

| Change | First call that saw it | What it shows |
|---|---|---|
| Break 1: remove `sqs:SendMessage` | first publish, +213 s, was already denied | applied within 213 s; the journey made no publish earlier |
| Fix 1: put it back | the first publish after the fix, at +212.2 s, was **still denied**; the next one, 0.2 s later, was allowed | the restore took up to about 3.5 minutes. Adding a permission was not instant. |
| Break 3: detach `shiphub-telemetry` | first denied export, +38.2 s | applied within 38 s (the collector exports every 60 s) |
| Fix 3: attach it again | no denial after the collector's next exports; alarm OK 3 min later | applied within about 1 minute |

Lesson: after an IAM fix, the first call can still fail. Wait for the next
call, or retry, before you declare the fix broken.

## Problems hit on the day

| # | Problem | Cause | Fix |
|---|---|---|---|
| P1 | Stack create failed early validation: `shiphub-webhook-dlq-not-empty` and `shiphub-tracking-dlq-not-empty` already exist | the template duplicated two DLQ alarms created with the queues before Day 41 (they notify the SNS topic `shiphub-alarms`) | the template no longer creates them; the dashboard shows the existing ones by name (`c749863`) |
| P2 | First `verify.sh all`: level 4 found 0 X-Ray traces | X-Ray stored the annotation as `shiphub.correlation_id`, which no filter can search (keys may only contain letters, digits and underscores); worker segments are named after their operation, not their service | the collector copies the attribute to `shiphub_correlation_id` and indexes that; level 4 reads the service from `otel.resource.service.name` (`5cf5526`). Kept: `first-run/` |
| P3 | `webhook processed` showed 21 for 7 webhooks | the EMF exporter sends counters as deltas but the histogram as a running total; summing it would pass any later window | level 4 counts only the increase inside the window (`50f1b9a`) |
| P4 | Second run: shipment stuck at `AT_DESTINATION_HUB` | the **local** Compose api-worker and tracking-worker read the same real SQS queues; they took the AWS run's messages, did not find the shipment locally and deleted them (`second-run/local-worker-took-aws-messages.txt`) | the local workers are stopped while AWS runs. Real fix (not done): separate queues per environment |
| P5 | `break.sh` printed nothing for 10 minutes | the account-ID mask (`sed`) buffered its output in the pipe | `sed -u` (`12bb79f`) |
| P6 | `config-fix` verification failed level 1: api-worker rollout IN_PROGRESS | `ecs wait services-stable` returns once running = desired, before the rollout completes | `config-fix` waits for COMPLETED (`3904c9c`). Kept: `break-2/fixed-too-early/` |
| P7 | `teardown.sh` looked hung | its question had no newline, so the line-by-line mask never printed it | the prompt ends with a newline |
| P8 | Fix 1's journey lost its BOOKED event | the booking publish ran while the restored permission was not yet applied; `booking.publish.failed` is logged and the event is dropped, with no retry | not fixed: an outbox for the booking event would retry it (known gap) |

## When something fails

| Symptom | Look at | Likely cause |
|---|---|---|
| `FAIL level 1` image differs | `05-services.txt` | services run another commit: `deploy.sh register` and `services`, or `GIT_SHA` not pinned |
| `FAIL level 1` rollout IN_PROGRESS | ECS → service → Deployments | too early: wait for COMPLETED |
| `FAIL level 3` history / carrier update | `/shiphub/api` errors `not authorized` or `booking.publish.failed`; drift on the task role | a task-role permission is missing (break 1), or something else consumes the queues (P4) |
| `FAIL level 3` seller not told live | `/shiphub/api-worker` `[SocketNotify]` | `API_URL` wrong (break 2) |
| `FAIL level 4` traces from one service | `/shiphub/otel-collector`, stream `<service>/…`; alarm `shiphub-telemetry-missing` | collector cannot send (break 3), or the collector container stopped |
| `FAIL level 4` traces from all services | the X-Ray console with the same query | annotation not indexed (P2) or exporter misconfigured |
| `FAIL level 4` metrics | `/shiphub/metrics` log streams, one per service | scrape target or `metric_declarations` mismatch |

## Cost

Telemetry for the session, from `deploy/cloudwatch-metrics.md`: about 21
custom metrics for a few hours, 3 alarms, 1 dashboard, and X-Ray within the
free tier. About $0.07 for the lab; $14.40/month worst case if it ran for a
month. The healthy-task counts added after review bring this to 33 metrics
on a healthy run (about $0.11 for a lab day, $18.00/month worst case), plus
one `PutMetricData` call a minute (about $0.015 a day). The rest is the Day 41 stack (ALB, RDS, 6 Fargate tasks), billed for about 3 h 31 min (09:13 to 12:44).

Budget: `My Monthly Cost Budget` (US$1.00, alert on actual cost). Month to
date it shows **US$4.33 (433%)**, and AWS emailed the alert when a day passed
$1 (`budget.png`, `budget-alert-email.png`, account ID masked). The alert
works; the US$1 amount is a tripwire, not the expected spend.

## Teardown proof (`13-teardown.txt`)

`verify.sh nothing-left` at 12:45:07Z printed PASS for all 11 lines:
the stack DELETED; no cluster, task, ALB, RDS instance, NAT gateway, Elastic
IP, public network interface, `shiphub-*` ECR repository or Cloud Map
namespace; no SSM parameter under `/shiphub/prod`. The SQS queues and the S3
bucket are kept on purpose, from before Day 41.

## Local check after Day 42 (`local/`)

The Compose stack, rebuilt from the Day 42 code, still works with Jaeger and
Prometheus:

- The journey passes all six steps, including the live DELIVERED update.
- Jaeger has this run's spans from all six services (api 56, worker 7,
  tracking 14, tracking-worker 7, carrier 6, carrier-worker 12).
- Prometheus has all 7 targets up and counted the order, the label, the
  delivery and 7 webhooks.

## Known gaps (after Day 42)

- The local Compose stack and AWS share the SQS queues (P4). Separate queues
  per environment would remove the risk.
- The booking event is dropped when its publish fails (P8). The carrier
  updates are retried; the booking is not.
- The api maps every error in `handleTrackingWebhook` to 400, so a database
  timeout is not retried as a 5xx would be (noted on Day 41).
- The histogram's running total cannot be summed over a time range, so the
  dashboard shows counter totals only (P3).
