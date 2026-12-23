# Deploying ShipHub to AWS (ECS on Fargate)

The deployment plan reviewed on Day 40. On Day 41 someone else can follow it
from top to bottom. **Day 40 created nothing in AWS.** Everything here is files
in Git, checked offline by:

```sh
npm run deploy:check        # the plan
npm run deploy:check:test   # the check itself catches what it should
```

| What | Where |
|---|---|
| Why ECS on Fargate, and what it costs | [`docs/adr/003-platform-ecs-fargate.md`](../docs/adr/003-platform-ecs-fargate.md) |
| One task definition per container (9) | [`task-definitions/`](task-definitions/) |
| ECS services (6), with circuit-breaker rollback | [`services/`](services/) |
| Execution role, task roles, GitHub OIDC role | [`iam/`](iam/) and [`iam/README.md`](iam/README.md) |
| Every setting that differs, laptop vs AWS; SSM names | [`settings.md`](settings.md) |
| Logs, metrics and traces in AWS | [`telemetry.md`](telemetry.md) |
| What is still undecided | [`open-decisions.md`](open-decisions.md) |
| The pipeline | [`../.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) |
| The offline check | [`scripts/check-deploy-plan.mjs`](scripts/check-deploy-plan.mjs) |

## Shape of the deployment

```
             Internet
                │ HTTPS (D6)
        ┌───────▼────────┐     /metrics* → 404
        │  ALB  :443/:80 │──── health check: GET /health/ready
        └───────┬────────┘
                │ :3000
   ┌────────────▼──────────┐  SQS send   ┌──────────────────────────┐
   │ api           (svc)   │────────────►│ shiphub-queue            │──► api-worker
   │ 0.5 vCPU / 1 GB       │────────────►│ tracking-result-queue    │──► tracking-worker
   └──┬─────────┬──────────┘             └──────────────────────────┘
      │         │ http://tracking-api.shiphub.local:3001   (Cloud Map DNS)
      │         └──────────────► tracking-api (svc)
      │ http://carrier.shiphub.local:4000
      └────────────────────────► carrier (svc) ──► carrier-worker
                                    └─ webhooks → http://api.shiphub.local:3000

 All tasks: Fargate, public subnets + public IP (no NAT, D2), one security group.
 Data: RDS PostgreSQL (shiphub, shiphub_tracking, mock_carrier), MongoDB (D3), S3 labels.
 Secrets: SSM Parameter Store /shiphub/prod/*, read by the execution role.
 Logs: CloudWatch /shiphub/<container>.
```

## The containers

| Task definition | Kind | Image (ECR repo : tag) | CPU / MB | Port | Health check (in container) | Task role |
|---|---|---|---|---|---|---|
| `shiphub-api` | service | `shiphub-api:<sha>` (Dockerfile `prod`) | 512 / 1024 | 3000 | `GET :3000/health/live` | `shiphub-api-task` |
| `shiphub-api-worker` | service | same image, `src/worker.js` | 256 / 512 | none | `GET :9464/metrics` | `shiphub-api-worker-task` |
| `shiphub-api-migrate` | one-off | same image, `db:migrate-pg && db:rebuild-view` | 256 / 512 | none | exits 0 | `shiphub-migrate-task` |
| `shiphub-tracking-api` | service | `shiphub-tracking:<sha>` (`runtime`) | 256 / 512 | 3001 | `GET :3001/health/live` | `shiphub-tracking-api-task` |
| `shiphub-tracking-worker` | service | same image, `src/worker.js` | 256 / 512 | none | `GET :9464/metrics` | `shiphub-tracking-worker-task` |
| `shiphub-tracking-migrate` | one-off | `shiphub-tracking-migrate:<sha>` (`migrate`) | 256 / 512 | none | exits 0 | `shiphub-migrate-task` |
| `shiphub-carrier` | service | `shiphub-carrier:<sha>` | 256 / 512 | 4000 | `GET :4000/health` | `shiphub-carrier-task` |
| `shiphub-carrier-worker` | service | same image, `src/worker.js` | 256 / 512 | none | none (no endpoint) | `shiphub-carrier-worker-task` |
| `shiphub-carrier-migrate` | one-off | same image, `scripts/migrate.js` | 256 / 512 | none | exits 0 | `shiphub-migrate-task` |

All 9 use the same execution role, `shiphub-ecs-execution`.

**Two health checks, two jobs** (from `docs/architecture/health.md`):

- The **container** health check calls **liveness** (`/health/live`), so ECS
  restarts a task only when the process itself is stuck. If it called
  readiness, an SQS outage would restart every task.
- The **ALB target group** calls **readiness** (`/health/ready`), so traffic
  stops going to an API task that cannot reach its database.

Images are tagged with the full git commit SHA that CI tested
(`github.event.workflow_run.head_sha`), never `latest`. The ECR repositories are
created with **tag immutability on**, so a SHA can never point at two images.

## Fail fast: a bad deployment refuses to start

With `NODE_ENV=production` (set in every task definition), each service's config
throws `ConfigValidationError` at start-up, listing every problem, when:

| Problem | Message |
|---|---|
| No database address (would fall back to the compose name `postgres`) | `PGHOST: required in production; the local default is not used` |
| A database, Mongo, carrier, tracking, Redis or OpenSearch address on localhost | `PGHOST: points at localhost; production cannot use a local address` |
| No `WEB_ORIGIN` (would fall back to `http://localhost:5173`) | `WEB_ORIGIN: required in production; the local default is not used` |
| Static AWS keys present | `AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY: must not be set in production; the ECS task role provides credentials` |
| Carrier: no `API_URL`, or localhost webhook URL | `API_URL: required in production; ...` |
| PostgreSQL without verified TLS (`PGSSLMODE` unset or `disable`) | `PGSSLMODE: production refuses an unencrypted PostgreSQL connection; set PGSSLMODE=verify-full and PGSSLROOTCERT to the AWS RDS CA bundle` |
| `PGSSLMODE` that skips the certificate check (`require`, `no-verify`) | `PGSSLMODE: must be one of disable, verify-full` |
| `verify-full` but the CA bundle is missing or not PEM | `PGSSLROOTCERT: required when PGSSLMODE=verify-full ...` / `could not read the CA bundle at ...` |

The task stops, ECS marks it unhealthy, the circuit breaker rolls the service
back, and the message is the last line in `/shiphub/<service>`. Covered by
`config-production.test.js` in all three services.

**PostgreSQL TLS (Day 41).** Every image carries the AWS RDS CA bundle at
`/app/certs/rds-global-bundle.pem` (downloaded in the Dockerfile from
`truststore.pki.rds.amazonaws.com`). With `PGSSLMODE=verify-full` the client
asks for TLS before sending the user name or password, checks that the
certificate chains to that bundle and that its name matches `PGHOST`, and
gives up if the server refuses TLS. On connect each service logs
`db.connected` with `tls: "TLSv1.3"` (or `"off"`), read from `pg_stat_ssl`.
The laptop leaves `PGSSLMODE` unset, which means `disable`, so compose's
`postgres` container works as before. Covered by `postgres-tls.test.js` in all
three services; `deploy:check` refuses a task definition without
`verify-full` and a Dockerfile without the bundle.

**Ports agree in four places**, and `deploy:check` compares all of them:

1. what the code listens on (`integer('PORT', …)`)
2. the Dockerfile `EXPOSE`
3. the `containerPort`
4. the health-check URL

This check found a real mismatch: `shiphub-tracking` defaulted to 3000 while
its Dockerfile, compose and the plan use 3001. The default is now 3001.

## The pipeline (`.github/workflows/deploy.yml`)

```
push to main ─► ShipHub CI (lint, unit, e2e, build, deploy:check)
                    │ green?
                    ▼ workflow_run, conclusion == 'success', event == push, vars.DEPLOY_ENABLED == 'true'
  1. checkout the exact SHA CI tested
  2. deploy:check (offline)
  3. OIDC → assume shiphub-github-deploy (no stored keys; environment "production")
  4. build each image ONCE, tag :<sha>, push (skipped if ECR already has that tag)
  5. render task definitions (envsubst only AWS_ACCOUNT_ID, AWS_REGION, GIT_SHA) → register
  6. run api-, tracking-, carrier-migrate ONCE as one-off tasks; any exit code ≠ 0 → stop, nothing rolled out
  7. update-service ×6 (create-service the first time) → wait services-stable
  8. verify each service's PRIMARY deployment is the new revision and COMPLETED;
     if the circuit breaker rolled back → job fails with the service name
```

**Rollback** is automatic. Every service has
`deploymentCircuitBreaker: { enable: true, rollback: true }` and
`minimumHealthyPercent: 100`, so old tasks keep serving until the new ones pass
their health checks. If the new tasks never become healthy, ECS goes back to the
last revision that worked.

**Manual rollback** to an older commit: re-run the deploy workflow of that
commit's CI run. Its image is still in ECR, so nothing is rebuilt.

**Migrations must be backward compatible**, because old tasks keep running
against the migrated schema during the rollout (and after a rollback). That
means expand first, then contract in a later release.

## Day 41: from nothing to a running ShipHub

Before starting, settle the decisions marked **blocks Day 41** in
`open-decisions.md` (D1, D2, D3, D13). Use an AWS role from your own shell
(SSO/`aws configure sso`), never long-lived keys. Region: `ap-southeast-2`.

1. **Infrastructure as code: `infra/shiphub.yml`** (CloudFormation, decision
   D13). One stack creates:
   - a VPC with 2 public subnets for the tasks and the ALB, and 2 private
     subnets for RDS (no NAT, decision D2)
   - the security group chain: internet → `shiphub-alb` (80) →
     `shiphub-tasks` (3000) → `shiphub-db` (5432). Tasks also reach each other
     on 3000, 3001 and 4000.
   - the ALB, with a target group of type `ip` on port 3000 that checks
     `/health/ready`, and a rule that answers `/internal*` and `/metrics*`
     with 404
   - RDS PostgreSQL 16 `db.t4g.micro`, Single-AZ, not public, encrypted
     storage, `rds.force_ssl=1`. Its password is read by name from
     `/shiphub/prod/postgres/root-password`. The services create the
     `shiphub_tracking` and `mock_carrier` databases themselves.
   - 4 ECR repositories (immutable tags, scan on push, keep the last 20
     images, emptied when the stack is deleted)
   - the 9 log groups with retention (`telemetry.md` §1)
   - the execution role and the 6 task roles (`iam/README.md`)
   - the cluster `shiphub` and the Cloud Map namespace `shiphub.local` with
     `api`, `tracking-api` and `carrier`
   - the String parameters it knows: the RDS host, both queue URLs, the labels
     bucket and `WEB_ORIGIN`

   Not in the stack:
   - The **SecureString** parameters (`settings.md`). CloudFormation cannot
     create them, so you create them by hand **before** the stack, because RDS
     reads its password from one.
   - The existing SQS queues and S3 bucket. They are passed in as parameters.
   - MongoDB Atlas (decision D3).
   - The GitHub OIDC role. Only one OIDC provider can exist per account, so
     it is created by hand if the workflow is used.

   `npm run deploy:check` compares the template with the task and service
   definitions: log groups, roles, repositories and outputs.
2. **GitHub** (only for the deploy workflow; `deploy.sh` does the same from your shell):
   - environment `production` (optionally with required reviewers)
   - repository **variables** (not secrets, none of them is a credential):
     `AWS_DEPLOY_ROLE_ARN`, `PUBLIC_SUBNET_A`, `PUBLIC_SUBNET_B`,
     `TASKS_SECURITY_GROUP`, `API_TARGET_GROUP_ARN`, `CLOUDMAP_API_ARN`,
     `CLOUDMAP_TRACKING_API_ARN`, `CLOUDMAP_CARRIER_ARN`
   - finally `DEPLOY_ENABLED=true`
3. **Deploy**: merge to `main`. CI runs, then the deploy workflow. The first run
   creates the 6 services.
4. **Verify**:
   - `curl https://<alb>/health` returns `200`
   - every service's tasks are `HEALTHY`
   - `/shiphub/api` shows `service.started`
   - book a shipment, then check that the tracking-worker log shows the event
   - an unknown path `/metrics` returns 404

**To stop paying between classes:** scale every service to `desiredCount 0`
and stop the RDS instance. Delete the ALB too if it won't be needed for a
while (`docs/adr/003-platform-ecs-fargate.md`, Cost).
