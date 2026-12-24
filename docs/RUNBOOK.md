# ShipHub runbook

You read this page when an alarm email arrives or when someone says ShipHub is broken.
Each alarm's description starts with `Runbook: docs/RUNBOOK.md#<alarm>. First: <command>`,
and that anchor points to the alarm's section below. `npm run docs:check` fails in CI if an alarm
has no section here, a section here has no alarm, or a command on this page does not exist.

How to start, deploy, roll back, rotate a secret and tear down: [RECIPES.md](RECIPES.md).
Readiness and known gaps: [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md).

## What runs where

| Piece | Where | Defined in |
|---|---|---|
| 6 ECS Fargate services: `api`, `api-worker`, `tracking-api`, `tracking-worker`, `carrier`, `carrier-worker` (1 task each) | cluster `shiphub`, ap-southeast-2 | `infra/shiphub.yml` (stack `shiphub`) |
| Public load balancer in front of `api` only | ALB `shiphub` | `infra/shiphub.yml` |
| PostgreSQL (one RDS instance) | RDS | `infra/shiphub.yml` |
| MongoDB (tracking events) | MongoDB Atlas (outside AWS) | by hand in Atlas |
| Queues `shiphub-queue`, `tracking-result-queue` and their DLQs | SQS | existing queues, long-lived; `infra/shiphub.yml` only writes their URLs to SSM |
| Alarm topic `shiphub-alarms` and the 4 queue alarms | SNS, CloudWatch | `infra/cloudwatch/alarms.yml` (stack `shiphub-alarms`, long-lived) |
| 4 service alarms, the healthy-task Lambda, dashboard `shiphub` | CloudWatch, Lambda | `infra/observability.yml` (stack `shiphub-observability`) |
| Logs | CloudWatch Logs `/shiphub/<service>`, `/shiphub/otel-collector`, `/aws/lambda/shiphub-healthy-tasks` | `infra/shiphub.yml`, `infra/observability.yml` |
| Traces | X-Ray, through an OpenTelemetry collector sidecar in each task | `deploy/otel/` |

## Access you need

- An AWS CLI login for the account (`aws configure sso`, then `aws sts get-caller-identity` must answer)
  with rights to read and update ECS, CloudWatch, Logs, SQS, SSM, CloudFormation and RDS. Region `ap-southeast-2` (the scripts set it; `AWS_REGION` overrides).
- A clone of this repository. The scripts are run from its root, for example `./deploy/scripts/verify.sh services`.
- `jq`, `bash`, Node 20 (for `npm run deploy:check`), and Docker only if you will build images.
- Read access to the alarm email list (the address subscribed to the `shiphub-alarms` topic).
- MongoDB Atlas project access, only for the tracking database.

Secrets live in SSM Parameter Store as SecureString. This page names them and never prints them;
no command here uses `--with-decryption`. The services read them at start-up, so a changed value
needs a new deployment ([RECIPES.md, rotate a secret](RECIPES.md#rotate-one-secret)).

| Parameter | Type | Used by |
|---|---|---|
| `/shiphub/prod/postgres/host` | String | api, api-worker, tracking-*, carrier-*, all migrations |
| `/shiphub/prod/postgres/root-password` | SecureString | the same; also the RDS master password |
| `/shiphub/prod/mongodb/uri` | SecureString | api, api-worker, api-migrate (Atlas) |
| `/shiphub/prod/api/jwt-secret` | SecureString | api, api-worker, api-migrate (signs sessions) |
| `/shiphub/prod/api/auth-private-key` | SecureString | api, api-worker, api-migrate |
| `/shiphub/prod/shared/internal-api-key` | SecureString | api, api-worker, api-migrate, tracking-* |
| `/shiphub/prod/carrier/mock-express-api-key`, `/shiphub/prod/carrier/swift-post-api-key` | SecureString | api*, carrier* |
| `/shiphub/prod/carrier/mock-express-webhook-secret`, `/shiphub/prod/carrier/swift-post-webhook-secret` | SecureString | api*, carrier* |
| `/shiphub/prod/demo/admin-password`, `/shiphub/prod/demo/seller-password` | SecureString | `deploy.sh seed` and `verify.sh journey` only |
| `/shiphub/prod/api/web-origin`, `/shiphub/prod/s3/labels-bucket` | String | api* |
| `/shiphub/prod/sqs/webhook-queue-url`, `/shiphub/prod/sqs/tracking-queue-url` | String | api*, tracking-* |

The full table, with where each value comes from, is in [deploy/settings.md](../deploy/settings.md).

List the names (never the values):

```bash
aws ssm describe-parameters --parameter-filters Key=Name,Option=BeginsWith,Values=/shiphub/prod/ --query 'Parameters[].Name' --output text
```

## The first five minutes of any incident

1. **Say you have it.** Reply to the alarm email (or the channel) with "looking at <alarm>, <time>". One person owns the incident.
2. **See the state of all alarms at once:**
   ```bash
   aws cloudwatch describe-alarms --alarm-name-prefix shiphub- --query 'MetricAlarms[].[AlarmName,StateValue,StateUpdatedTimestamp]' --output table
   ```
   Several alarms together usually have one cause: no healthy task explains 5xx and missing telemetry.
3. **Check what is running and which commit it is:**
   ```bash
   ./deploy/scripts/verify.sh services
   ```
   A `FAIL` line names the service. If a deploy happened in the last hour, the deploy is the first suspect: [roll back](RECIPES.md#roll-back).
4. **Open the dashboard** `shiphub` (CloudWatch, ap-southeast-2) and compare each widget with the table below.
5. **Read the newest error lines:**
   ```bash
   ./deploy/scripts/verify.sh logs
   ```
   Then go to the alarm's own section below. Write down every command you ran and every change you made by hand,
   so Git can be brought back in line afterwards.

If customers cannot use ShipHub at all and you cannot see why in five minutes, roll back the newest deploy first
and diagnose afterwards.

## The dashboard

Dashboard `shiphub` in `infra/observability.yml`. "Normal" is what a quiet day and the Day 43 smoke load
from Fargate (about 1 request per second) showed.

| Widget | Normal | Worry when |
|---|---|---|
| Requests | 0 when idle; about 0.6 to 1.2 per second during the Day 43 smoke | it drops to 0 while sellers are known to be active, or jumps far above usual traffic (a loop or an attack) |
| Errors | 0 target 5xx; a few 4xx from expired sessions | any 5xx that repeats; more than 5 in 5 minutes fires `shiphub-api-5xx` |
| Latency (target response time) | p95 about 200 ms (rates p95 204 ms, webhooks p95 59 ms on Day 43) | p95 above 1 s for 5 minutes, or p99 above 2 s |
| CPU % | 1 to 16 % per service (api peaked at 10.7 % under smoke load) | above 70 % for 10 minutes on any service |
| Memory % | 13 to 24 % per service | above 80 %, or a line that only climbs (a leak) |
| Healthy tasks per service (ECS health status), stacked: 6 when all are healthy | exactly 6, one per service | below 6 for more than 2 minutes; `shiphub-service-no-healthy-task` fires |
| Orders (total in the time range) | grows with seller activity; 0 when idle | 0 while the journey test or sellers are creating orders |
| Labels (total in the time range) | about one per order that is bought | far fewer than orders (label purchase failing) |
| Deliveries and failures (total) | failures 0 | any failure count that keeps rising |
| Carrier webhooks sent (total) | rises with labels; 45 in the Day 43 webhook smoke | flat while labels are sold: carrier-worker is stuck |
| Messages waiting | 0 on both queues and both DLQs | anything on a DLQ; above 50 on the tracking queue for 5 minutes |
| Age of oldest message (s) | 0 | above 300 s: a worker is not reading |
| Alarms | all 8 OK (grey or green) | any red: go to its section below |
| Latest error lines (all six services) | empty or a few validation errors | any repeated error, `not authorized`, `ECONNREFUSED`, `fetch failed` |

RDS has no widget; check it with `./deploy/scripts/verify.sh metrics` (Day 43 normal: CPU 4 to 5 %,
4 to 7 connections, about 185 MiB free memory).

## Alarms

Every alarm sends to the SNS topic `shiphub-alarms` both when it goes into ALARM and when it comes back to OK.

| Alarm | Stack | Fires when |
|---|---|---|
| [shiphub-api-5xx](#shiphub-api-5xx) | shiphub-observability | more than 5 target 5xx in 5 minutes |
| [shiphub-api-no-healthy-target](#shiphub-api-no-healthy-target) | shiphub-observability | the ALB has no healthy api target for 2 minutes |
| [shiphub-service-no-healthy-task](#shiphub-service-no-healthy-task) | shiphub-observability | any of the 6 services has 0 healthy tasks for 2 minutes |
| [shiphub-telemetry-missing](#shiphub-telemetry-missing) | shiphub-observability | fewer than 6 collectors report for 3 minutes |
| [shiphub-tracking-queue-depth-high](#shiphub-tracking-queue-depth-high) | shiphub-alarms | more than 50 messages on the tracking queue for 5 minutes |
| [shiphub-tracking-queue-oldest-message-old](#shiphub-tracking-queue-oldest-message-old) | shiphub-alarms | oldest tracking message older than 300 s for 5 minutes |
| [shiphub-tracking-dlq-not-empty](#shiphub-tracking-dlq-not-empty) | shiphub-alarms | any message on `tracking-result-dlqueue` |
| [shiphub-webhook-dlq-not-empty](#shiphub-webhook-dlq-not-empty) | shiphub-alarms | any message on `shiphub-dlqueue` |

### shiphub-api-5xx

**What it means:** the api returned more than 5 server errors (HTTP 5xx from the target, not from the ALB) in 5 minutes.

**Who is hurt:** sellers: logging in, creating orders, buying labels or reading tracking fail with an error page.

**When it is expected:** during `break.sh permission` and `deploy.sh break-ssm` drills, and for a minute while the database restarts. Never during a normal deploy (the rollout keeps the old task until the new one is healthy).

**Steps:**
1. See whether the api is up and which commit it runs:
   ```bash
   ./deploy/scripts/verify.sh ready
   ```
2. Read the api's newest errors:
   ```bash
   aws logs tail /shiphub/api --since 15m --filter-pattern ERROR
   ```
   `not authorized to perform` means an IAM change (compare `infra/shiphub.yml`); `ECONNREFUSED` or `timeout` with a database host means RDS (step 4).
3. If a deploy happened in the last hour, roll the api back:
   ```bash
   ./deploy/scripts/deploy.sh rollback api
   ```
4. Check the database and the queues the api depends on:
   ```bash
   ./deploy/scripts/verify.sh internal
   ```
5. Check that IAM was not changed by hand (drift `IN_SYNC` expected):
   ```bash
   aws cloudformation detect-stack-drift --stack-name shiphub
   ```

**Fixed when:** `./deploy/scripts/verify.sh ready` passes, the Errors widget shows no new 5xx for 5 minutes and the alarm emails OK.

### shiphub-api-no-healthy-target

**What it means:** the load balancer has had no healthy api target for 2 minutes, so every public request gets a 503 from the ALB.

**Who is hurt:** everyone: the whole public API is down.

**When it is expected:** while the stack is being created or torn down, and in the no-task drill when `api` is scaled to 0.

**Steps:**
1. See the target health and the reason:
   ```bash
   ./deploy/scripts/verify.sh targets
   ```
2. See whether the api service has a running task and a finished rollout:
   ```bash
   ./deploy/scripts/verify.sh services
   ```
3. If the desired count is 0, put it back to 1:
   ```bash
   aws ecs update-service --cluster shiphub --service api --desired-count 1
   ```
4. If tasks start and stop, read why the last one stopped:
   ```bash
   aws ecs describe-tasks --cluster shiphub --tasks "$(aws ecs list-tasks --cluster shiphub --service-name api --desired-status STOPPED --query 'taskArns[0]' --output text)" --query 'tasks[0].[stoppedReason,containers[0].reason]' --output text
   ```
   `ResourceInitializationError` with an SSM name means a missing parameter; a failing health check means the app does not start: `aws logs tail /shiphub/api --since 15m`.
5. If it began with a deploy, roll back:
   ```bash
   ./deploy/scripts/deploy.sh rollback api
   ```

**Fixed when:** `./deploy/scripts/verify.sh targets` shows the target `healthy`, `./deploy/scripts/verify.sh ready` passes, and the alarm emails OK (about 2 minutes after the target turns healthy).

### shiphub-service-no-healthy-task

**What it means:** at least one of the six ECS services has had no healthy task for 2 minutes. The Lambda `shiphub-healthy-tasks` publishes `ShipHub/ECS HealthyTaskCount` per service every minute; the alarm takes the lowest of the six and treats a missing value as 0, so a stopped service, a dead Lambda or a deleted cluster all fire it.

**Who is hurt:** depends on the service: `api` stops everything; `api-worker` stops live tracking updates; `tracking-api` stops tracking history; `tracking-worker` lets the tracking queue grow; `carrier` stops label purchase; `carrier-worker` stops carrier webhooks.

**When it is expected:** while the stacks are created or torn down, during the no-task drill (one service scaled to 0), and for 1 to 2 minutes after a task crashes until ECS replaces it (Day 42: carrier-worker was 0/1 for about 1 minute).

**Steps:**
1. Find the service with no task:
   ```bash
   ./deploy/scripts/verify.sh services
   ```
2. If its desired count is 0, put it back to 1 (here `carrier-worker`; use the service the step above names):
   ```bash
   aws ecs update-service --cluster shiphub --service carrier-worker --desired-count 1
   ```
3. If the desired count is 1 but nothing stays running, read the service events:
   ```bash
   aws ecs describe-services --cluster shiphub --services carrier-worker --query 'services[0].events[:5].[createdAt,message]' --output text
   ```
   and the service's log group, for example `aws logs tail /shiphub/carrier-worker --since 15m`.
4. If every service looks fine, the Lambda may have stopped publishing:
   ```bash
   aws logs tail /aws/lambda/shiphub-healthy-tasks --since 15m
   ```
5. If it began with a deploy, roll that service back:
   ```bash
   ./deploy/scripts/deploy.sh rollback carrier-worker
   ```

**Fixed when:** `./deploy/scripts/verify.sh services` has no `FAIL` line, the Healthy tasks widget shows 6, and the alarm emails OK (2 to 3 minutes after the task is healthy).

### shiphub-telemetry-missing

**What it means:** fewer than 6 OpenTelemetry collectors have reported their `up` metric for 3 minutes. Traces and app metrics from at least one service are not reaching CloudWatch and X-Ray.

**Who is hurt:** no customer directly; the team is blind for that service, and the order and label widgets under-count.

**When it is expected:** during start-up and teardown, when a service is scaled to 0 (it fires together with `shiphub-service-no-healthy-task`), and in the `break.sh telemetry` drill.

**Steps:**
1. Read the collectors' newest log lines:
   ```bash
   aws logs tail /shiphub/otel-collector --since 15m
   ```
   `not authorized to perform: xray:PutTraceSegments` or `cloudwatch:PutMetricData` means the policy `shiphub-telemetry` was changed.
2. Check every level of telemetry:
   ```bash
   ./deploy/scripts/verify.sh telemetry
   ```
3. If a service has no task, follow [shiphub-service-no-healthy-task](#shiphub-service-no-healthy-task) first.
4. If the policy was changed by hand, check for drift and redeploy the stack from code:
   ```bash
   aws cloudformation detect-stack-drift --stack-name shiphub
   ```

**Fixed when:** `./deploy/scripts/verify.sh telemetry` passes and the alarm emails OK.

### shiphub-tracking-queue-depth-high

**What it means:** more than 50 messages have waited on `tracking-result-queue` for 5 minutes: tracking-worker is not keeping up or is not reading.

**Who is hurt:** sellers and their buyers: tracking pages show old status; the carrier's updates are delayed, not lost.

**When it is expected:** briefly during a load test bigger than the Day 43 smoke, and while tracking-worker is scaled to 0.

**Steps:**
1. Check that tracking-worker runs:
   ```bash
   ./deploy/scripts/verify.sh services
   ```
2. See the queue's depth and age:
   ```bash
   ./deploy/scripts/verify.sh age
   ```
3. Read tracking-worker's errors (MongoDB Atlas unreachable is the usual cause):
   ```bash
   aws logs tail /shiphub/tracking-worker --since 15m --filter-pattern ERROR
   ```
4. If it is only slow, add one task, and write down that you did (scale back to 1 when the queue is empty):
   ```bash
   aws ecs update-service --cluster shiphub --service tracking-worker --desired-count 2
   ```

**Fixed when:** the Messages waiting widget falls back toward 0 and the alarm emails OK; the service is back to 1 task.

### shiphub-tracking-queue-oldest-message-old

**What it means:** the oldest message on `tracking-result-queue` is older than 300 seconds and has been for 5 minutes: nothing is reading, or one message keeps failing.

**Who is hurt:** the same as queue depth: tracking status is late.

**When it is expected:** while tracking-worker is scaled to 0 or crashing.

**Steps:**
1. Check that tracking-worker runs:
   ```bash
   ./deploy/scripts/verify.sh services
   ```
2. See the age of the oldest message on each queue:
   ```bash
   ./deploy/scripts/verify.sh age
   ```
3. Read tracking-worker's errors:
   ```bash
   aws logs tail /shiphub/tracking-worker --since 15m --filter-pattern ERROR
   ```
4. If one message keeps failing, it moves to the DLQ after its maximum receives; follow [shiphub-tracking-dlq-not-empty](#shiphub-tracking-dlq-not-empty).

**Fixed when:** the Age of oldest message widget is back to 0 and the alarm emails OK.

### shiphub-tracking-dlq-not-empty

**What it means:** at least one tracking message failed every retry and is now on `tracking-result-dlqueue`.

**Who is hurt:** one shipment's tracking history misses an event until the message is replayed.

**When it is expected:** never in normal use. In a drill only if you made tracking-worker fail on purpose.

**Steps:**
1. Count the messages:
   ```bash
   aws sqs get-queue-attributes --queue-url "$(aws sqs get-queue-url --queue-name tracking-result-dlqueue --query QueueUrl --output text)" --attribute-names ApproximateNumberOfMessages
   ```
2. Find why it failed in tracking-worker's log:
   ```bash
   aws logs tail /shiphub/tracking-worker --since 1h --filter-pattern ERROR
   ```
3. Fix the cause (a code fix is a normal deploy: [RECIPES.md](RECIPES.md#deploy)).
4. Move the messages back to their queue:
   ```bash
   aws sqs start-message-move-task --source-arn "$(aws sqs get-queue-attributes --queue-url "$(aws sqs get-queue-url --queue-name tracking-result-dlqueue --query QueueUrl --output text)" --attribute-names QueueArn --query Attributes.QueueArn --output text)"
   ```

**Fixed when:** the DLQ count is 0, tracking-worker logs no new error for the replayed messages, and the alarm emails OK.

### shiphub-webhook-dlq-not-empty

**What it means:** at least one shipment webhook message failed every retry and is now on `shiphub-dlqueue`.

**Who is hurt:** one seller missed a status change for one shipment until the message is replayed.

**When it is expected:** never in normal use; during `break.sh permission` webhooks are refused and can land here.

**Steps:**
1. Count the messages:
   ```bash
   aws sqs get-queue-attributes --queue-url "$(aws sqs get-queue-url --queue-name shiphub-dlqueue --query QueueUrl --output text)" --attribute-names ApproximateNumberOfMessages
   ```
2. Find why it failed in api-worker's log:
   ```bash
   aws logs tail /shiphub/api-worker --since 1h --filter-pattern ERROR
   ```
3. Fix the cause; if it was a drill, run its fix (for example `./deploy/scripts/break.sh permission-fix`).
4. Move the messages back to their queue:
   ```bash
   aws sqs start-message-move-task --source-arn "$(aws sqs get-queue-attributes --queue-url "$(aws sqs get-queue-url --queue-name shiphub-dlqueue --query QueueUrl --output text)" --attribute-names QueueArn --query Attributes.QueueArn --output text)"
   ```

**Fixed when:** the DLQ count is 0, `./deploy/scripts/verify.sh journey` passes, and the alarm emails OK.

## After the incident

- Put back anything changed by hand (desired counts, policies), or write down exactly what is still different from Git.
- Run `./deploy/scripts/verify.sh all`.
- If this page made you hesitate, change it in the same pull request as the fix.
