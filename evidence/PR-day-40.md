# Day 40: deployment plan for ECS on Fargate (no AWS resources created)

## What this PR adds

| Task | Where |
|---|---|
| 1. Platform ADR, with cost per class day and per month | `docs/adr/003-platform-ecs-fargate.md` |
| 2. One task definition per container (3 services, 3 workers, 3 migrations) | `deploy/task-definitions/*.json`, `deploy/services/*.json` |
| 3. Two IAM roles per task, no access keys | `deploy/iam/` (+ `README.md`) |
| 4. Secrets by SSM name; laptop-vs-AWS settings table | `deploy/settings.md` |
| 5. Production refuses a bad config; ports checked | `*/config*.js`, `config-production.test.js` ×3 |
| 6. Pipeline after green CI, OIDC, SHA tags, migrate once, rollback; offline check in CI | `.github/workflows/deploy.yml`, `deploy/scripts/check-deploy-plan.mjs`, `ci.yml` |
| 7. Telemetry routing and open decisions | `deploy/telemetry.md`, `deploy/open-decisions.md` |
| Runbook for Day 41 | `deploy/README.md` |

Bugs found and fixed while doing this:

- `shiphub-tracking` listened on **3000** by default, but its Dockerfile `EXPOSE`, compose and the plan use **3001**. The default is now 3001, and `deploy:check` compares code ↔ Dockerfile ↔ `containerPort` ↔ health check.
- `shiphub-api` read `WEB_ORIGIN` through `string(sources.WEB_ORIGIN, …)` (an undefined name), so it **always** used `http://localhost:5173`. It now reads `WEB_ORIGIN`.
- `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` were **required** by the API and tracking configs. They are now optional (laptop only) and **refused in production**, where the task role is used.

## Platform ADR: ECS on Fargate, with cost

Prices are for `ap-southeast-2`; they are to be checked in the AWS Pricing Calculator before Day 41.

| | Per hour | Per class day (8 h) | Per month (730 h) |
|---|---|---|---|
| 6 Fargate tasks + 8 public IPv4 + ALB + RDS `db.t4g.micro` | ≈ $0.198 | **≈ $1.60** (≈ $4.75 if left running 24 h) | **≈ $150** always on / **≈ $56** on 20 class days |

Alternatives: EKS would add $73/month for its control plane; a NAT gateway would add $43/month, so the tasks use public subnets.

**What would change the decision:**

- More than about 15–20 services, or a need for Kubernetes tooling → EKS.
- Steady busy load → ECS on EC2.
- A budget under about $30/month → one VM with compose.

## One task definition, its two roles and its secrets by name (`deploy/task-definitions/api.json`, trimmed)

```json
{
  "family": "shiphub-api",
  "cpu": "512", "memory": "1024",
  "executionRoleArn": "arn:aws:iam::${AWS_ACCOUNT_ID}:role/shiphub-ecs-execution",
  "taskRoleArn":      "arn:aws:iam::${AWS_ACCOUNT_ID}:role/shiphub-api-task",
  "containerDefinitions": [{
    "name": "api",
    "image": "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/shiphub-api:${GIT_SHA}",
    "portMappings": [{ "containerPort": 3000 }],
    "healthCheck": { "command": ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/health/live')…"] },
    "logConfiguration": { "logDriver": "awslogs",
      "options": { "awslogs-group": "/shiphub/api", "awslogs-stream-prefix": "api", "awslogs-region": "${AWS_REGION}" } },
    "secrets": [
      { "name": "PGHOST",       "valueFrom": "/shiphub/prod/postgres/host" },
      { "name": "PG_ROOT_PASS", "valueFrom": "/shiphub/prod/postgres/root-password" },
      { "name": "JWT_SECRET",   "valueFrom": "/shiphub/prod/api/jwt-secret" },
      "… 11 more, names only"
    ]
  }]
}
```

The two roles:

- **Execution role:** pulls `shiphub-*` images from ECR, runs `ssm:GetParameters` on `/shiphub/prod/*` with `kms:Decrypt` via SSM, and writes to `/shiphub/*` logs.
- **Task role (`shiphub-api-task`):** `sqs:SendMessage` + `GetQueueAttributes` on the two queues, and `s3:PutObject` / `GetObject` on the labels bucket. Nothing else.

## Settings: laptop vs AWS (excerpt; full table in `deploy/settings.md`)

| Variable | Laptop | AWS | AWS value |
|---|---|---|---|
| `PGHOST` | `postgres` | SSM `/shiphub/prod/postgres/host` | **OPEN**: RDS endpoint |
| `PG_ROOT_PASS` | `secrets/pg_root_pass` | SSM SecureString `/shiphub/prod/postgres/root-password` | **OPEN** |
| `MONGODB_URI` | `mongo` + secret file | SSM SecureString `/shiphub/prod/mongodb/uri` | **OPEN** (D3) |
| `WEB_ORIGIN` | `http://localhost:5173` | SSM `/shiphub/prod/api/web-origin` | **OPEN** (D6) |
| `AWS_ACCESS_KEY_ID` | Docker secret | **not set**, refused in production | task role |
| `TRACKING_SERVICE_URL` | `http://tracking-api:3001` | `http://tracking-api.shiphub.local:3001` | Cloud Map |

## CI trigger (`.github/workflows/deploy.yml`)

```yaml
on:
  workflow_run:
    workflows: ["ShipHub CI"]
    types: [completed]
    branches: [main]
permissions:
  id-token: write          # OIDC, no stored keys
jobs:
  deploy:
    if: >-
      github.event.workflow_run.conclusion == 'success' &&
      github.event.workflow_run.event == 'push' &&
      vars.DEPLOY_ENABLED == 'true'      # off until Day 41
```

The workflow runs these steps in order:

1. Run the offline check.
2. Log in with OIDC.
3. Build each image once and tag it with `head_sha`.
4. Register the task definitions.
5. Run the 3 migrations once as one-off tasks, stopping on any non-zero exit.
6. Run `update-service`, or `create-service` on the first deployment.
7. Wait for `services-stable`, then fail if the circuit breaker rolled back.

## Telemetry (`deploy/telemetry.md`)

- **Logs:** `awslogs` → one CloudWatch log group per container (`/shiphub/<name>`). Retention is 14 days, and 30 days for migrations. The groups are created up front with their retention. JSON logs can be queried by `correlationId` in Logs Insights.
- **Free metrics:**
  - ECS: CPU and memory
  - ALB: requests, 5xx, latency, healthy hosts
  - SQS: depth and age of the oldest message
  - RDS: CPU, connections, storage
- **Application metrics and traces:** **OPEN (D5)**. The recommendation is an ADOT sidecar sending EMF to CloudWatch and traces to X-Ray. Until then `OTEL_SDK_DISABLED=true`, and the ALB returns 404 for `/metrics`.

## Open decisions (`deploy/open-decisions.md`)

14 decisions, each with options, a recommendation, an owner and a date. These four block Day 41:

- **D1:** account and region
- **D2:** public subnets vs NAT
- **D3:** Atlas vs DocumentDB
- **D13:** console vs CLI vs Terraform

The others cover Redis, metrics and traces, web hosting and HTTPS, the production seed, per-service DB users, OpenSearch, the mock carrier, alarms, scaling the API past 1 task, and the execution-role scope.

## Offline plan check output (`npm run deploy:check`, runs in CI with no AWS)

```
  ✔ deploy/task-definitions/api.json: service, two roles, SHA image, awslogs, 14 secrets by name
  … (all 9 task definitions)
  ✔ 9 task definitions cover every service, worker and migration
  ✔ 14 SSM parameter names, all listed in deploy/settings.md
  ✔ deploy/services/*.json: circuit breaker with rollback (×6)
  ✔ IAM policies parse and grant no Action "*"
  ✔ .github/workflows/deploy.yml: after green CI on main, OIDC, SHA tags, migrate then rollout, waits for healthy
  ✔ no access keys, private keys or secret-looking values in deploy/ or the workflow
Deployment plan check passed (offline, no AWS calls).
```

The check has its own 12 tests (`npm run deploy:check:test`), which prove it refuses each of these:

- an image tagged `:latest`
- one role used for both jobs
- a secret in `environment`
- static AWS keys
- a port that doesn't match
- a localhost address
- a missing database address
- a service with no rollback
- a pipeline with stored keys or no CI gate

Full output: `evidence/day40-deploy-plan-check.txt`.

## Production refuses a bad configuration

```
$ NODE_ENV=production PGHOST=localhost node shiphub-api/server.js
ConfigValidationError: Invalid configuration:
- PGHOST: points at localhost; production cannot use a local address
- MONGO_HOST: required in production; the local default is not used
…
```

## Verification

- `npm run lint`: 0 problems.
- Unit tests:
  - api: 206 pass, 0 fail (1 todo)
  - tracking: 46 pass, 0 fail (4 skipped)
  - carrier: 27 pass, 0 fail
  - offline check: 12 pass
- `npm run dev`: every container healthy. `GET /health` returns `ok` for postgres, mongo, sqs and redis; tracking and carrier health return `ok`; web returns 200.
- **No AWS resources were created**: no cluster, load balancer, NAT gateway or database. No secrets, keys or `.env` files are committed.
