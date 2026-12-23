# Day 41: deploy ShipHub to ECS on Fargate and verify it in CloudWatch

## Summary

ShipHub ran in AWS (`ap-southeast-2`) on ECS Fargate for `34 h 24 min`
(2026-12-21 15:44 → 2026-12-23 02:08 UTC, across three sessions), was verified
end to end, broken on purpose, and torn down. Nothing
billed per hour remains (`13-teardown.txt`).

- **Infrastructure as code:** `infra/shiphub.yml` (CloudFormation). It creates:
  - ECR repositories with immutable tags
  - one log group per service, with retention
  - an execution role and one least-privilege task role per service
  - the security group chain: internet → ALB → tasks → RDS
  - the ALB, whose target group checks `/health/ready`
  - RDS PostgreSQL with `rds.force_ssl`
  - the cluster and Cloud Map
- **Secrets** are in SSM Parameter Store and referenced by name only. RDS reads its own password from SSM.
- **Images** were built once for `linux/amd64`, tagged with commit `4a8ad34a25ee`.
- **Order of the deploy:**
  1. the offline plan check
  2. the task definitions are registered
  3. the migrations run as one-off tasks
  4. the services are created, but only after every migration exits 0, with the circuit breaker and rollback on
- **PostgreSQL over TLS** with the server certificate verified against the AWS RDS CA bundle. Production refuses an
  unencrypted connection with a clear message (`postgres-tls.test.js` in all three services). Docker Compose is unchanged.

## Review response (2026-12-23)

The fixes were redeployed from infrastructure code to a fresh stack, checked in AWS, and torn down the
same day: created 11:56:02 and deleted 13:33:33 IST (**1 h 37 min**). Details and exact messages are in
`runbook.md` → "Review follow-up". Evidence is in `review/` (account ID masked).

| Review point | Fix | Evidence |
|---|---|---|
| **Task 2:** carrier and carrier-worker shared a task role | New `shiphub-carrier-worker-task`; every service and worker has its own role. Neither carrier role has a policy, because neither calls AWS. `npm run deploy:check` now fails on a shared role (with a test) | `review/task-roles.png`, `review/role-carrier-task.png`, `review/role-carrier-worker-task.png` |
| **Task 6:** no correlation IDs in the carrier logs | JSON logs with `correlationId` in both carrier services. The carrier reads and echoes `x-correlation-id` and stores it with the shipment and outbox rows (migration 003), so the tracking and webhook workers log under it and pass it on to the api | `review/10-logs-insights.txt`: carrier **3** and carrier-worker **13** lines (were 0 and 0); `review/carrier-logs.png`, `review/carrier-worker-logs.png` |
| **Task 7:** the environment lived 34 h 24 min | Same-day lifecycle. `verify.sh age` exits 1 once the stack is older than 8 h | `review/stack-deleted-same-day.png`, `review/13-teardown.txt` (every line `PASS`), `review/timings.log` |

Found and fixed during the redeploy:
- **The api-worker had no `API_URL`.** Live updates to sellers failed in AWS with `[SocketNotify] Error reaching shiphub-api: fetch failed`. Fixed, with a `deploy:check` rule; not yet seen working in AWS.
- **`deploy.sh services` reported "FAILED … rolled back" for rollouts that were still `IN_PROGRESS`.**
- **A slow read-model rebuild during `migrate`** (Atlas kept 5,000 orders).


| | |
|---|---|
| Billed per hour | 6 Fargate tasks, 8 public IPv4 addresses, the ALB, RDS `db.t4g.micro` |
| Estimated | ≈ $0.20 / hour |
| Measured (Cost Explorer, usage before credits) | `$3.86` for `32.3 h` (12-21 and 12-22; 12-23 not posted yet) = `≈ $0.10 / hour` without Route 53's flat $0.50, `≈ $0.12` with it. Final ≈ $4.05. Credits covered it: $0 paid |
| Budget | `US$1.00` / day with an email alert, created before anything else (`budget.png`); it alerted twice |

## Evidence (`evidence/day-41/`, account ID masked)

| Requirement | File |
|---|---|
| Stack created (`CREATE_COMPLETE`) | `stack.png` |
| Images in ECR, immutable SHA tags | `03-ecr.txt`, `ecr-registered.png` |
| Task definitions registered (offline plan check first) | `task-definitions-registered.png` |
| Migrations exited 0 before any service | `04-migrate.txt`, `migrate-status.png` |
| Desired tasks running, rollouts completed | `05-services.txt`, `services.png` |
| ALB targets healthy | `06-targets.txt`, `target-groups-loadbalencing.png` |
| Readiness shows every database connected (TLS) | `07-ready.txt` |
| Internal paths unreachable from outside | `08-internal-blocked.txt` |
| Journey order → label → carrier event, through every service and worker | `09-journey.txt`, `correlation-id.txt` |
| One correlation ID across every service in one Logs Insights query | `10-logs-insights.txt`, `logs.png` |
| AWS metric baseline per service | `11-metrics-baseline.md`, `metrics.png` |
| Deliberate failure: AWS message, where it was found, the fix | `12-break.txt`, `12-break.md` |
| Nothing billed per hour remains | `13-teardown.txt`, `stack-deleted.png` |
| Budget with an email alert; cost | `budget.png`, `cost.png` |
| Command order and timings | `runbook.md`, `timings.log` |

## Deliberate failure

The api task definition was pointed at `/shiphub/prod/api/jwt-secret-TYPO`. The
new tasks stopped with `TaskFailedToStart`:

```
ResourceInitializationError: unable to pull secrets or registry auth: execution resource retrieval failed:
unable to retrieve secrets from ssm: service call has been retried 1 time(s): invalid ssm parameters: /shiphub/prod/api/jwt-secret-TYPO
```

It was found under ECS → api → Tasks → Stopped → Stopped reason, and in the service events; nothing
reaches CloudWatch Logs because the container never starts. After 4 failed tasks the circuit breaker
rolled back to `shiphub-api:1`, about 11 minutes (662 s) after the rollout began, while the old task kept serving (no downtime). The fix was `deploy.sh fix-ssm`.

## Code changes

- `shiphub-api`, `shiphub-tracking`, `shiphub-carrier`:
  - `PGSSLMODE` / `PGSSLROOTCERT` in each config
  - the RDS CA bundle in each image
  - `tls` logged from `pg_stat_ssl` on connect
  - `application_name` fixed in tracking and carrier
- `shiphub-api/seeders/seller-seeder.js`: refuses the default demo password in production.
- `deploy/`:
  - TLS settings in all task definitions
  - the one-off `api-demo-seed` task
  - queue names corrected to the real queues
  - `deploy:check` now also checks the TLS settings, the CA bundle in each Dockerfile, and that the
    CloudFormation template matches the plan
  - `deploy.sh`, `verify.sh`, `teardown.sh`, `journey.mjs`
  - fixed on the day: `awslogs-create-group` removed from the task definitions (ECS rejects `"false"`);
    `journey.mjs` waits for the `order_status_view` read model (asynchronous, ≈ 4 s lag)
- `infra/shiphub.yml`: new.

## How to check

- [ ] `npm test` in `shiphub-api`, `shiphub-tracking`, `shiphub-carrier`
- [ ] `npm run deploy:check && npm run deploy:check:test`
- [ ] `npm run dev`, then `curl localhost:3000/health/ready`: the laptop still runs without TLS
- [ ] CI green
- [ ] No secret, connection string or unmasked account ID in this PR or its screenshots

## Known gaps

- **Null status window in the read model.** The projector pushes an order item, then sets its status in a
  second write; a `sellerItems` query in between fails on the non-null `SellerItem.status`. Fix: one `$push` with the status.
- ~~**The carrier does not log correlation IDs.**~~ Fixed after review (see "Review response").
- **No application metrics in AWS.** `/metrics` is blocked at the ALB and nothing scrapes it (decision D5).
- **`deploy.yml` cannot run yet.** No GitHub OIDC provider or deploy role, no repository variables.
- **`verify.sh` passes on empty results** (no services, no targets). It should fail.
- Problems hit on the day and their fixes: `runbook.md` → "Problems hit on the day".
