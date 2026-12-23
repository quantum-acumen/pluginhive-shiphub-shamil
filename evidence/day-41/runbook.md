# Runbook: ShipHub on ECS Fargate (Day 41)

How to bring ShipHub up in AWS, check it, break it on purpose and tear it all
down, with the times measured on the day. Step-by-step console help is in
[`deploy/DAY-41-GUIDE.md`](../../deploy/DAY-41-GUIDE.md); this is the record.

- **Region:** `ap-southeast-2`. **Account:** masked as `<account>` everywhere.
- **Commit deployed:** `4a8ad34a25ee` (images and task definitions; the task definitions also carry the `awslogs-create-group` fix, problem 2)
- **Date:** 2026-12-21 to 2026-12-23 (UTC). **Operator:** Shamil Rahman
- The **Actual** column comes from `timings.log` (one line per script run, failed runs included). Times are UTC.

## Before you start

| Check | How |
|---|---|
| AWS Budget with an email alert exists | Billing → Budgets (`01-budget.png`); `deploy.sh preflight` warns if none |
| Logged in with a role, not long-lived keys | `aws sts get-caller-identity` |
| Tests, lint and CI green on this commit | `npm test` in each service, `npm run deploy:check`, GitHub Actions |
| Docker Compose still works (no TLS on the laptop) | `npm run dev`, then `curl localhost:3000/health/ready` |
| MongoDB Atlas M0 in Sydney, URI at hand | Atlas → Connect → Drivers |

## Command order

Run from the repo root. Each script stops at the first failure and prints the AWS message.

| # | Command | What it does | Expected | Actual |
|---|---|---|---|---|
| 1 | `aws ssm put-parameter ...` (guide step 12) | 11 SecureStrings: DB, Mongo, JWT, keys, webhook secrets, demo logins | 2 min | by hand before the stack; the Mongo URI had to be re-entered (problem 3) |
| 2 | `aws cloudformation deploy --stack-name shiphub --template-file infra/shiphub.yml ...` | VPC, security group chain, ALB, RDS, ECR, log groups, roles, cluster, Cloud Map, String parameters. **Billing per hour starts.** | 12–15 min | **7 min 48 s** (15:44:47 → 15:52:35 on 12-21), after a first try failed on a name conflict (problem 1) |
| 3 | `deploy/scripts/deploy.sh preflight` | login, Budget, clean tree, stack ready, all 16 SSM names exist | < 1 min | 12 s (failed twice first: uncommitted files) |
| 4 | `deploy/scripts/deploy.sh build` | 4 images, `linux/amd64`, tag = commit SHA, pushed once | 5–10 min | 180 s |
| 5 | `deploy/scripts/deploy.sh register` | `deploy:check` offline, then 10 task definitions | 1 min | 24 s (failed twice first: problem 2) |
| 6 | `deploy/scripts/deploy.sh migrate` | api, tracking, carrier migrations one at a time; **stops unless each exits 0** | 3–5 min | 183 s (failed once first: problem 3) |
| 7 | `deploy/scripts/deploy.sh services` | 6 services, circuit breaker + rollback, wait until stable and `COMPLETED` | 5–10 min | 49 s for the last run; the first run failed (problem 4) |
| 8 | `deploy/scripts/deploy.sh seed` | demo sellers, items and an admin for the journey (passwords from SSM) | 1–2 min | 126 s |
| 9 | `deploy/scripts/verify.sh all` | services, targets, readiness, internal paths | 2–3 min | services 19 s, targets 7 s, ready 80 s, internal 42 s (re-run after step 8, problem 6) |
| 10 | `deploy/scripts/verify.sh journey` then `verify.sh logs` | order → label → carrier event; one Logs Insights query | 2–6 min | journey 28 s (failed twice first: problem 5), logs 9 s |
| 11 | `deploy/scripts/verify.sh metrics` | AWS metric baseline per service | 1 min | 41 s |
| 12 | `deploy/scripts/deploy.sh break-ssm`, then `fix-ssm` | deliberate failure and its fix | 10–15 min | break 662 s, fix 27 s |
| 13 | `deploy/scripts/teardown.sh` | services → tasks → task definitions → stack → SSM | 10–15 min | 246 s (stack delete 1 min 42 s; first attempt aborted, problem 7) |
| 14 | `deploy/scripts/verify.sh nothing-left` | proves nothing billed per hour remains | < 1 min | 20 s, every line PASS |
| | **Total** (stack created → stack deleted) | | **≈ 1.5–2 h** | **34 h 24 min** (stack lived 12-21 15:44 → 12-23 02:08 across three sessions; about 1.5 h of script time) |

## Verification results

| Requirement | Evidence | Result |
|---|---|---|
| Every service at its desired count, rollout `COMPLETED` | `05-services.txt`, `05-services.png` | **Pass**: 6/6 at 1/1, rollout `COMPLETED` on revision 1 |
| ALB targets healthy (`/health/ready`) | `06-targets.txt`, `06-targets.png` | **Pass**: 1 target, `healthy` |
| Readiness: every database connected, PostgreSQL over TLS | `07-ready.txt` (`tls: TLSv1.x` per service) | **Pass**: postgres, mongo, sqs `up`; tracking-api and carrier answer inside the VPC; every service `TLSv1.3`. The api says `degraded` only because Redis (optional, not deployed) is down |
| `/internal*` and `/metrics*` are 404 through the ALB; task IPs do not answer | `08-internal-blocked.txt` | **Pass**: 10/10 requests 404; the 3 task IPs time out |
| One journey: order → label → carrier event, through every service and the workers | `09-journey.txt` | **Pass**: ORD-005003 → MOCK_EXPRESS label `BOOKED` → tracking history (2 events) → carrier status update processed by the api-worker |
| One correlation ID in every service's logs, one Logs Insights query, followed to the worker | `10-logs-insights.txt`, `10-logs-insights.png` | **Partial**: 25 lines in api, api-worker, tracking-api, tracking-worker; 0 in carrier and carrier-worker (gap B) |
| AWS metric baseline per service | `11-metrics-baseline.md` | **Pass**: CPU 0.7–9.6 %, memory 4–13 %, ALB 68 ms, no 5XX, queues empty |
| Production refuses an unencrypted database connection | `postgres-tls.test.js` in all three services (CI) | **Pass** (CI); RDS also has `rds.force_ssl=1` |

Logs Insights query (log groups `/shiphub/api`, `/shiphub/api-worker`,
`/shiphub/tracking-api`, `/shiphub/tracking-worker`, `/shiphub/carrier`,
`/shiphub/carrier-worker`):

```
fields @timestamp, @log, service, event, message, @message
| filter correlationId = "<id from correlation-id.txt>" or @message like "<id>"
| sort @timestamp asc
| limit 500
```

## Deliberate failure

| | |
|---|---|
| What was broken | api task definition reads `/shiphub/prod/api/jwt-secret-TYPO`, a parameter that does not exist |
| Exact AWS message | `ResourceInitializationError: unable to pull secrets or registry auth: execution resource retrieval failed: unable to retrieve secrets from ssm: service call has been retried 1 time(s): invalid ssm parameters: /shiphub/prod/api/jwt-secret-TYPO` (stop code `TaskFailedToStart`) |
| Where it was found | ECS → Clusters → shiphub → Services → api → Tasks → Stopped → Stopped reason; also the service's Events tab |
| Why | the execution role asks SSM for that name when the task starts; SSM answers ParameterNotFound, so the container is never created |
| What ECS did | circuit breaker marked the deployment `FAILED` after `4` failed tasks and rolled back to `shiphub-api:1`; the old task kept serving (minimum healthy 100 %) |
| Fix | `deploy.sh fix-ssm`: the good revision back, the broken one deregistered |
| Time to detect / to recover | `≈ 1` min / `≈ 11` min (662 s, by the circuit breaker on its own); details in `12-break.md` |

## Cost

Billed per hour while the stack exists (estimate from ADR 003, `ap-southeast-2`;
check the Pricing Calculator for current prices):

| Item | Quantity | ≈ per hour |
|---|---|---|
| Fargate: api (0.5 vCPU, 1 GB) | 1 task | $0.030 |
| Fargate: workers, tracking-api, carrier (0.25 vCPU, 0.5 GB) | 5 tasks | $0.074 |
| Public IPv4 addresses | 6 tasks + 2 ALB | $0.040 |
| Application Load Balancer (+ minimal LCU) | 1 | $0.025–0.035 |
| RDS PostgreSQL `db.t4g.micro`, Single-AZ, 20 GB gp3 | 1 | $0.030 |
| **Total** | | **≈ $0.20 / hour** |

Not billed per hour: ECR storage, CloudWatch Logs (per GB), SSM standard
parameters (free), the Route 53 zone behind Cloud Map ($0.50 / month, not
charged if deleted within 12 hours), Atlas M0 (free).

| Measured | Value |
|---|---|
| Stack created → deleted (CloudFormation events) | `34 h 24 min` (2026-12-21 15:44 → 2026-12-23 02:08 UTC) |
| Cost Explorer, grouped by service, charge type **Usage** (credits excluded) | **$3.86** for 12-21 and 12-22: ECS $1.26, RDS $0.75, ELB $0.71, VPC (public IPv4) $0.64, Route 53 $0.50 (`14-cost.png`). 12-23 (the last 2 h 08 min) not yet in Cost Explorer: ≈ $0.20 more, ≈ $4.05 in all |
| Measured cost per hour | **≈ $0.10 / hour** ($3.36 for 32.3 h, without Route 53's flat $0.50 per hosted zone); ≈ $0.12 / hour with it. About half the $0.20 estimate: Fargate and RDS cost less than assumed. The zone lived over 12 h, so its $0.50 was charged |

Account credits covered all of it, so the amount paid was $0. Cost Explorer shows **net** cost by default, which is $0.00 here; filter **Charge type → exclude Credit** to see the usage. The daily budget of US$1.00 alerted twice (US$3.31 on 12-22).

## Teardown proof

`13-teardown.txt`: every line must be `PASS`. Stack gone; no ECS
cluster or task, load balancer, RDS instance, NAT gateway, Elastic IP, public
IPv4 interface, ECR repository, Cloud Map namespace or `/shiphub/prod`
parameter in `ap-southeast-2`. The SQS queues and S3 bucket from before Day 41
are kept on purpose (not billed per hour).

## When something fails

| Symptom | Where to look | Usual cause |
|---|---|---|
| Stack `ROLLBACK_COMPLETE` | CloudFormation → shiphub → Events → first `CREATE_FAILED` | a parameter missing in SSM, a name already in use; delete the stack, fix, retry |
| Migration exits non-zero | `04-migrate.txt`, CloudWatch `/shiphub/*-migrate` | database or Mongo URI wrong, Atlas network access |
| Task stops before the container starts | ECS → Tasks → Stopped → Stopped reason | `ResourceInitializationError`: SSM name wrong, or the image tag not in ECR |
| Task starts then exits at once | CloudWatch `/shiphub/<service>`, last line | `Invalid configuration:` lists every bad setting (fail fast) |
| Target unhealthy | EC2 → Target Groups → shiphub-api → Targets | `/health/ready` 503: a dependency down; see the response body |
| `PGSSLMODE: production refuses ...` | `/shiphub/<service>` | the task definition lost `PGSSLMODE=verify-full` (`deploy:check` should have caught it) |
| `unable to verify the first certificate` | `/shiphub/<service>` | `PGSSLROOTCERT` is not the RDS bundle in the image |

## Problems hit on the day

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 | `cloudformation deploy`: `Failed to create the changeset ... [AWS::EarlyValidation::ResourceExistenceCheck]` | An empty ECS cluster `shiphub`, made by hand earlier, already existed, and the stack names its cluster `shiphub`. The real reason is only in `aws cloudformation describe-events --change-set-name <id>` (`NAME_CONFLICT_VALIDATION`) | Deleted the empty cluster, deployed again |
| 2 | `register`: `Log driver awslogs option 'awslogs-create-group' should only be set to 'true', else omit option` | All 10 task definitions set `"awslogs-create-group": "false"`; ECS accepts only `"true"` | Removed the option (off is the default). `deploy:check` checks structure only, so AWS was the first to reject it |
| 3 | `api-migrate` exit 1: `MONGODB_URI: invalid MongoDB connection URI`, then `querySrv ENOTFOUND _mongodb._tcp.shiphub.xxxx.mongodb.net` | `read -rs` in step 12 captured the pasted `put` lines that followed (13 lines in one parameter); the only URI in them was a placeholder | Stored the real Atlas URI on its own. Paste only the URI at that prompt |
| 4 | `api-worker`, `tracking-api`, `tracking-worker`: circuit breaker `tasks failed to start` | `services` was run before `migrate` had succeeded: `database "shiphub_tracking" does not exist` and the bad Mongo URI. Re-running `services` did not help: same revision, so no new deployment | `update-service --force-new-deployment` on the 3 after migrate. Order matters: migrate, then services |
| 5 | `journey`: `order ORD-005001 is not in the seller's items`, then `Cannot return null for non-nullable field SellerItem.status` | `sellerItems` reads the `order_status_view` read model, projected asynchronously (≈ 4 s lag), and the projector writes the item and its status in two steps | `journey.mjs` polls for up to 30 s and retries that error (gap A) |
| 6 | Phase 4 checks printed `None` or nothing, yet ended `ok` | Run before the services existed; `verify.sh` does not fail on an empty result | Re-ran after step 8. `verify.sh` should fail on empty results |
| 7 | `teardown.sh`: `nothing deleted` | Pasted together with the next command, which became the answer to "Type delete" | Run `teardown.sh` alone and type `delete` |

## Known gaps (after Day 41)

- **A. Null status window in the read model.** `orderStatusViewProjector.js`
  pushes the item, then sets its status in a second write; a `sellerItems` query
  in between fails on the non-null `SellerItem.status`. Fix: put the initial
  status in the same `$push`.
- **B. The carrier does not log correlation IDs.** *Fixed after review, see
  below.* The api sends `x-correlation-id`, but `shiphub-carrier` neither read
  nor logged it (plain-text logs, no request log).
- **C. No application metrics in AWS.** `/metrics` is blocked at the ALB and
  nothing scrapes it (decision D5 open); the baseline uses AWS's own metrics.
- **D. `deploy.yml` cannot run yet.** No GitHub OIDC provider or deploy role,
  and no repository variables (`DEPLOY_ENABLED` is off).

## Review follow-up (redeployed and torn down on 2026-12-23)

The review found three problems. The fixes were deployed to a fresh stack
from infrastructure code, checked in AWS, and torn down the same day.
Evidence is in `review/` (account ID masked).

| Review point | Fix | Proof in AWS |
|---|---|---|
| **Task 2:** carrier and carrier-worker shared a task role | `shiphub-carrier-worker-task` added; each service has its own role; `deploy:check` refuses a shared role | `review/task-roles.png`, `review/role-carrier-task.png`, `review/role-carrier-worker-task.png` (both: 0 policies); `review/role-api-task.png` for contrast (inline `shiphub-api`) |
| **Task 6:** no correlation IDs in the carrier logs | The carrier reads, echoes, keeps and logs `x-correlation-id`, and passes it to its workers | `review/10-logs-insights.txt`: carrier **3**, carrier-worker **13** (Day 41: 0 and 0); `review/carrier-logs.png`, `review/carrier-worker-logs.png` |
| **Task 7:** the environment lived 34 h 24 min | Same-day run; `verify.sh age` fails past 8 h | Created **11:56:02**, deleted **13:33:33** IST on 12-23 (**1 h 37 min**), `review/stack-deleted-same-day.png`; `review/13-teardown.txt`: every line `PASS` |

### Task 2: one task role per service

| Role | Service | Policy | Why |
|---|---|---|---|
| `shiphub-carrier-task` | carrier | none | the carrier API makes no AWS calls (the `@aws-sdk/*` packages in its `package.json` are not imported by `src/`) |
| `shiphub-carrier-worker-task` | carrier-worker | none | the tracking and webhook workers use only PostgreSQL and HTTP |

Changed: `infra/shiphub.yml` (new `CarrierWorkerTaskRole`),
`deploy/task-definitions/carrier-worker.json`, `deploy/iam/README.md`,
`deploy/README.md`. `npm run deploy:check` now fails when two services or
workers share a task role:

```
deploy/task-definitions: task role shiphub-carrier-task is shared by shiphub-carrier and shiphub-carrier-worker; give each service its own
```

The three one-off migrations still share `shiphub-migrate-task`.

### Task 6: the correlation ID through both carrier services

| Where | Change |
|---|---|
| carrier API | `correlationMiddleware()` reads `x-correlation-id` (the api sends it on every carrier call), or makes one, echoes it back, and keeps it in `AsyncLocalStorage`. One JSON `http.request` line per request |
| every carrier log line | `src/shared/logger.js` writes one JSON object per line (`timestamp`, `level`, `service`, `message`, `correlationId`, …), the same shape as the other services, so `filter correlationId = ...` matches. Secrets are redacted by key name |
| carrier → carrier-worker | the ID is stored with the shipment (`metadata.correlation_id`) and on each outbox row (migration `003_webhook_outbox_correlation_id.sql`, applied in `review/04-migrate.txt`) |
| carrier-worker | `tracking.status.changed` and `webhook.delivered` / `webhook.delivery.failed` are logged under that ID, and the webhook to the api carries `x-correlation-id`, so the api's `carrier.webhook.accepted` joins the same request |

The journey's ID `day41-cba09457-6dd1-49da-97a0-8bf155034332`, in one Logs
Insights query over all six groups (`review/10-logs-insights.txt`):

```
Lines per log group:
  /shiphub/api             66
  /shiphub/api-worker      7
  /shiphub/tracking-api    21
  /shiphub/tracking-worker 4
  /shiphub/carrier         3
  /shiphub/carrier-worker  13
```

The chain is now visible end to end. Each step is joined by the same ID:
- 07:45:15.822: the carrier logs the label request, and the api logs it as `carrier.request`.
- 07:47:42.778: the carrier-worker logs `tracking.status.changed`.
- 07:47:44.197: the api logs `carrier.webhook.accepted`.
- 07:47:44.237: the carrier-worker logs `webhook.delivered`.

Locally: `tests/observability.test.js` (7 tests) and the carrier suite (41) pass.

### Task 7: the environment lived 34 h 24 min

The Day 41 stack was created on 12-21 at 15:44 and deleted on 12-23 at 02:08
UTC. It was left running between three working sessions, though the deploy
and checks took about 1.5 h of script time. That cost about $3.36 more than a
same-day run, and the time cannot be taken back.

What changed:

- **One session, one environment.** A deploy starts only when the full
  deploy, verify and teardown run fits in the same working day. The session
  ends with `teardown.sh` and `verify.sh nothing-left`, even when evidence is
  still missing.
- **A failing check, not a reminder.** `verify.sh age` reads the stack's
  `CreationTime` and exits 1 once it is older than `MAX_HOURS` (default 8).
  Today it printed `stack shiphub created 2026-12-23T06:26:02.289000+00:00, 1 h ago (limit 8 h)`.
  Past the limit it fails with `ERROR: stack shiphub is <n> h old: run deploy/scripts/teardown.sh today`.
- **This review's redeploy followed the rule:** created 06:26:02 and deleted
  08:03:33 UTC on 2026-12-23, so **1 h 37 min**. `nothing-left` passed every
  line at 08:10:58 UTC.

### Today's run (`review/timings.log`)

| Step | Time | Note |
|---|---|---|
| stack create | created 06:26:02 UTC | from `infra/shiphub.yml`; the Budget alert kept (checked by preflight) |
| preflight, build, register | 12 s, 232 s, 20 s | images `a4175081eb9d` |
| migrate | 1,199 s FAILED, then 183 s ok | problem R1 |
| services | 99 s "FAILED" (false), all `COMPLETED` a minute later | problem R2 |
| seed | 118 s | 5,000 orders by `insertMany` |
| verify: services, targets, ready, internal | 17 s, 8 s, 77 s, 41 s | all ok; every service `TLSv1.3` |
| journey, logs, age | 249 s, 10 s, 2 s | ok |
| api-worker `API_URL` fix: register, services | 21 s, 293 s | problem R3 |
| teardown, nothing-left | 249 s, 22 s | every line `PASS` |

### Problems hit during the review run

| # | Exact message | Cause | Fix |
|---|---|---|---|
| R1 | `deploy.sh migrate`: no output for 20 min after `Connected to MongoDB`, then `api-migrate still running after 30 min` | `db:rebuild-view` replays **every** order into `order_status_view`, one by one, over the internet to Atlas M0. Atlas is outside AWS and kept Day 41's 5,000 seeded orders, so the rebuild reached 695, then 1.6K of 5,000 in 35 min (≈ 45 orders/min, ≈ 95 min in total). On Day 41 `orders` was still empty when the migrations ran | Stopped the task, dropped `orders` and `order_status_view` in Atlas, `migrate` again: 183 s. The seed refilled `orders`. Day 42: rebuild only when the view is empty |
| R2 | `api: FAILED, primary is shiphub-api:3 (IN_PROGRESS): rolled back` (5 of 6 services) | Nothing failed. `aws ecs wait services-stable` only compares running with desired, so a **new** service counts as "stable" while its rollout is still `IN_PROGRESS`. All 6 were `COMPLETED` with 0 failed tasks a minute later | `deploy.sh` now waits for each rollout to end and reports what it found, not an assumed rollback |
| R3 | api-worker: `[SocketNotify] Error reaching shiphub-api: fetch failed` | The api-worker had no `API_URL` and fell back to the Compose name `http://api:3000`, which does not resolve in AWS: sellers got no live update (Day 41 too, unnoticed: the journey stops at the webhook) | `API_URL=http://api.shiphub.local:3000` in `api-worker.json`; `deploy:check` refuses an api-worker without it. Registered and rolled out (`COMPLETED`), but the journey run after it was interrupted, so the fix is **not yet seen working in AWS**: Day 42's journey checks the live update |

Also seen: the carrier-worker retried one `SHIPMENT_STATUS_CHANGED` webhook 8
times (07:45:19 → 07:47:38, growing backoff) before it was delivered at
07:47:44. The error text went with the log groups at teardown. Locally the
same retry came from `Webhook returned HTTP 400`. That was a database timeout
in the api, which `handleTrackingWebhook` reports as 400 because it turns any
unexpected error into `badRequest`. The Day 42 run captures the AWS message.
`09-journey.txt` from the 07:44 run was overwritten by the interrupted later
run. Its result shows in the logs above.
