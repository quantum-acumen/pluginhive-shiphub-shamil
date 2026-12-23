# Day 41: step-by-step guide

Follow this guide from top to bottom. Each step says **who** does it:
- **Claude** means a code change in the repo.
- **You** means you do it in a browser or a terminal.

Region everywhere: **Asia Pacific (Sydney) `ap-southeast-2`**. In the AWS Console, check the
region menu in the top-right corner before every step.

> Rules for the whole day
> - Never put a password, key or connection string in a file in the repo, a screenshot, a log or the PR.
> - Before saving a screenshot, cover the 12-digit account ID (paint or blur).
> - Start a stopwatch now. Write each step's start and end time in `evidence/day-41/runbook.md`.

---

## Phase 0: Get the repo ready (about 15 min)

### Step 1. Commit the leftover refactor work (You)
```sh
cd ~/projects/shiphub-capstone
git checkout refactor/api-folder-structure
git status                      # shows ARCHITECTURE.md, deploy/*.md modified
git add ARCHITECTURE.md deploy/README.md deploy/iam/README.md deploy/telemetry.md
git commit -m "docs: update paths after api folder refactor"
git push
```
Then on **GitHub → Pull requests → New pull request**, choose `refactor/api-folder-structure` → `main`.
Wait for CI to pass, then **Merge**.

### Step 2. Create the Day 41 branch (You)
```sh
git checkout main && git pull
git checkout -b day-41
```

### Step 3. Write down the decisions (You)
Open `deploy/open-decisions.md` and mark these as **Decided**:
- **D1:** `ap-southeast-2`, the account that already has the SQS queues and the S3 bucket
- **D2:** 2 public subnets, no NAT gateway, tasks get a public IP
- **D3:** MongoDB Atlas M0 (free)
- **D13:** CloudFormation (`infra/shiphub.yml`)

---

## Phase 1: Code changes (Claude writes, you review, about 3 h)

### Step 4. PostgreSQL TLS (Claude) ✅ done
In api, tracking and carrier, `src/.../config/postgres.js`:
- With `PGSSLMODE=verify-full`, the code connects with `ssl: { ca: <RDS bundle>, rejectUnauthorized: true }`.
- When `NODE_ENV=production` and TLS is off, startup stops with this message:
  `PGSSLMODE: production refuses an unencrypted PostgreSQL connection; set PGSSLMODE=verify-full and PGSSLROOTCERT to the AWS RDS CA bundle`.
- Each Docker image gets the AWS bundle `global-bundle.pem` at `/app/certs/rds-global-bundle.pem`.
- A new test covers this.
- Compose does not set `PGSSLMODE`, so the laptop keeps working as before.
- `application_name` becomes the real service name.

### Step 5. CloudFormation template (Claude) ✅ done
`infra/shiphub.yml` creates:
- a VPC with 2 public subnets and 2 private DB subnets
- 3 security groups in a chain: ALB → tasks → RDS
- the ALB, with its target group on `/health/ready` and a 404 rule for `/internal*` and `/metrics*`
- RDS PostgreSQL 16 with `rds.force_ssl=1`
- 4 ECR repos (immutable tags)
- 9 log groups with retention
- an execution role and 6 task roles
- the ECS cluster
- Cloud Map `shiphub.local`
- the String SSM parameters it knows: the RDS host, the queue URLs, the bucket and `WEB_ORIGIN`

It reuses your existing SQS queues (`shiphub-queue`, `tracking-result-queue`) and labels bucket.
`npm run deploy:check` checks it against the task definitions.

### Step 6. Scripts (Claude) ✅ done
In `deploy/scripts/`. Each script masks the account ID in everything it prints and saves,
and writes every step's start and duration to `evidence/day-41/timings.log` for the runbook.

| Script | What it does |
|---|---|
| `deploy.sh preflight` | login, Budget present, clean git tree, stack ready, every SSM name exists |
| `deploy.sh build` | builds each image once for `linux/amd64`, tagged with the commit SHA, and pushes it |
| `deploy.sh register` | runs `deploy:check`, then registers the 10 task definitions |
| `deploy.sh migrate` | runs the 3 migrations one at a time, and stops unless each exits 0 |
| `deploy.sh services` | creates the 6 services (circuit breaker and rollback on), waits until they are stable |
| `deploy.sh seed` | one-off demo data for the journey, with its passwords read from SSM |
| `deploy.sh break-ssm` / `fix-ssm` | the deliberate failure (step 25) and its fix |
| `verify.sh services/targets/ready/internal/journey/logs/metrics/nothing-left` | the evidence for steps 18–24 and 27 |
| `journey.mjs` | admin creates an order → seller buys a label → tracking history → carrier status update, all under one correlation ID |
| `teardown.sh` | services → tasks → task definitions → stack → SSM parameters |

### Step 7. Runbook and PR templates (Claude) ✅ done
`evidence/day-41/runbook.md` and `evidence/day-41/PR.md`, with blanks for you to fill in.

### Step 8. Check that nothing broke (You)
```sh
docker compose up -d --build                 # whole stack must start
curl -s localhost:3000/health/ready          # every database "up"
cd shiphub-api && npm test && cd ..
cd shiphub-tracking && npm test && cd ..
cd shiphub-carrier && npm test && cd ..
npm run deploy:check && npm run deploy:check:test
docker compose down
git add -A && git commit -m "feat(deploy): day 41 infra, tls, scripts"
git push -u origin day-41
```
On **GitHub → Actions**, wait until the CI run for `day-41` is green.

---

## Phase 2: Set up AWS (all on one day, about 1 h)

### Step 9. Install and log in to the AWS CLI (You)
```sh
aws --version                       # needs v2
aws configure sso                   # or: aws configure (only if your course gives you keys)
aws sts get-caller-identity         # shows your account, which proves login works
export AWS_REGION=ap-southeast-2
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
```

### Step 10. Budget with an email alert (You, do this before creating anything)
1. AWS Console → search **Billing and Cost Management** → left menu **Budgets** → **Create budget**.
2. Choose **Use a template** → **Monthly cost budget**.
3. Budget name: `shiphub-day41`. Amount: `10` USD. Email: your email.
4. Click **Create budget**.
5. Open the budget → **Alerts** tab. Check there is an alert at **85% actual**.
   Add one at **50% forecasted** (Edit → Add alert threshold).
6. 📸 Take a screenshot of the budget page → `evidence/day-41/01-budget.png`, with the account ID masked.

### Step 11. MongoDB Atlas M0 (You)
1. Go to https://cloud.mongodb.com → sign up or log in → **Create** a project named `shiphub`.
2. **Create a cluster** → **M0 Free** → Provider **AWS**, Region **Sydney (ap-southeast-2)** →
   name `shiphub` → **Create Deployment**.
3. Database user: username `shiphub`, then **Autogenerate Secure Password**. Copy the password into a password manager, never into a file.
4. Left menu **Network Access** → **Add IP Address** → **Allow access from anywhere** (`0.0.0.0/0`) → Confirm.
   This is needed because Fargate public IPs change. Atlas always uses TLS.
5. **Database** → **Connect** → **Drivers** → copy the URI. It looks like
   `mongodb+srv://shiphub:<password>@shiphub.xxxx.mongodb.net/`.
   Add the database name `shiphub` after the `/`:
   `...mongodb.net/shiphub?retryWrites=true&w=majority`.

### Step 12. Put the secrets in SSM Parameter Store (You, before the stack)
RDS reads its master password from SSM when the stack creates it, so the secrets go in first.
None of these commands prints a value.
```sh
P=/shiphub/prod
put() { aws ssm put-parameter --name "$1" --type SecureString --value "$2" --overwrite >/dev/null && echo "ok $1"; }

# RDS password: hex only, because RDS refuses / @ " and spaces
put $P/postgres/root-password              "$(openssl rand -hex 24)"

read -rs -p "Atlas URI: " MURI; echo; put $P/mongodb/uri "$MURI"; unset MURI

put $P/api/jwt-secret                      "$(openssl rand -hex 32)"
put $P/api/auth-private-key                "$(openssl genrsa 2048 2>/dev/null | base64 -w0)"
put $P/shared/internal-api-key             "$(openssl rand -hex 32)"
put $P/carrier/mock-express-api-key        "$(openssl rand -hex 24)"
put $P/carrier/swift-post-api-key          "$(openssl rand -hex 24)"
put $P/carrier/mock-express-webhook-secret "$(openssl rand -hex 32)"
put $P/carrier/swift-post-webhook-secret   "$(openssl rand -hex 32)"

# Demo logins for the journey (deploy.sh seed). The seeders refuse their Git defaults in production.
put $P/demo/admin-password                 "$(openssl rand -hex 16)"
put $P/demo/seller-password                "$(openssl rand -hex 16)"
```
That makes 11 SecureStrings. The other 5 parameters are Strings that the stack creates in step 13.
Check that the 11 names exist. This lists names only, never values:
```sh
aws ssm get-parameters-by-path --path /shiphub/prod --recursive --query "Parameters[].Name"
```
In the Console, **Systems Manager** → **Parameter Store** shows the same names.

### Step 13. Deploy the infrastructure stack (You)
You need two values:
- `LABELS_BUCKET`: your existing labels bucket. Find it under **S3** → Buckets → the name starting with `shiphub-shipment-labels`.
- `WEB_ORIGIN`: the API refuses a non-HTTPS origin in production. The web app is not deployed today (decision D6),
  so use a placeholder such as `https://shiphub-web.invalid`. `curl` and the journey don't use CORS, so they still work.

```sh
LABELS_BUCKET=<your labels bucket name>     # do not commit it: it contains the account ID
aws cloudformation deploy \
  --stack-name shiphub \
  --template-file infra/shiphub.yml \
  --capabilities CAPABILITY_NAMED_IAM \
  --tags Project=shiphub \
  --parameter-overrides LabelsBucketName=$LABELS_BUCKET WebOrigin=https://shiphub-web.invalid
```
You can also use the Console: **CloudFormation** → **Create stack** → **With new resources** → **Upload a template file** →
`infra/shiphub.yml` → fill in `LabelsBucketName` and `WebOrigin` → Next → Next → add the tag `Project=shiphub` →
tick **I acknowledge that AWS CloudFormation might create IAM resources with custom names** → **Submit**.

- RDS makes this take about 10–15 min. Watch **CloudFormation → shiphub → Events**.
- When the status is `CREATE_COMPLETE`, open the **Outputs** tab. It lists the subnets, the tasks security group,
  the target group ARN, the ALB DNS name, the RDS endpoint and the Cloud Map ARNs. `deploy.sh` reads these by itself.
- 📸 Screenshot the stack with `CREATE_COMPLETE` → `evidence/day-41/02-stack.png`.
- Write down the time. **Billing per hour starts now.**
- Now all 16 parameters exist: run the `get-parameters-by-path` command from step 12 again.

If the stack fails, open **Events** and find the first `CREATE_FAILED`: its **Status reason** is the real AWS message.
CloudFormation rolls back by itself. Delete the failed stack before trying again:
`aws cloudformation delete-stack --stack-name shiphub`.

## Phase 3: Deploy (about 45 min)

Each command prints `start` and `end` lines and records the duration in `evidence/day-41/timings.log`.
All the output has the account ID replaced by `<account>`.

### Step 14. Check, then build and push the images (You)
```sh
./deploy/scripts/deploy.sh preflight   # must end without ERROR
./deploy/scripts/deploy.sh build       # about 5–10 min the first time
```
`build` builds each image once with `docker buildx build --platform linux/amd64`, tags it with the commit SHA,
and pushes it. It refuses to run with uncommitted changes, so each image really is that commit.
Check in the Console: **ECR** → **Repositories** → each has 1 image with the SHA tag, and **Tag immutability: Immutable**.
📸 → `evidence/day-41/03-ecr.png` (the text version is `03-ecr.txt`).

### Step 15. Offline check, then register the task definitions (You)
```sh
./deploy/scripts/deploy.sh register    # runs npm run deploy:check first and stops if it fails
```
Console: **ECS** → **Task definitions** shows 10 families `shiphub-*`, at revision 1.

### Step 16. Run the migrations once (You)
```sh
./deploy/scripts/deploy.sh migrate     # → 04-migrate.txt
```
The migrations are `api-migrate`, `tracking-migrate` and `carrier-migrate`. For each one, the script:
1. runs the task
2. waits until it stops
3. prints its exit code and its last log lines

**If one does not exit 0, the script stops and creates no services.**
In the Console: **ECS → Clusters → shiphub → Tasks** → filter **Stopped** → click a task → **Stopped reason**, then the **Logs** tab.
📸 Screenshot the 3 stopped tasks with `Exit code 0` → `04-migrate.png`.

### Step 17. Create the services, then the demo data (You)
```sh
./deploy/scripts/deploy.sh services    # about 5–10 min
./deploy/scripts/deploy.sh seed        # demo sellers, items and an admin, with the passwords from step 12
```
`services` creates the 6 services with the circuit breaker and rollback on, waits until all are stable, and checks
that each one's rollout is `COMPLETED` on this commit.
Console: **ECS → Clusters → shiphub → Services** shows all 6 with **Desired 1 / Running 1** and **Last deployment: Completed**.

---

## Phase 4: Gather the evidence (about 1 h)

Each `verify.sh` command saves its output to `evidence/day-41/`, with the account ID masked.

### Step 18. Tasks and rollouts (You)
```sh
./deploy/scripts/verify.sh services    # → 05-services.txt
```
📸 The Console Services list → `05-services.png`.

### Step 19. ALB targets are healthy (You)
```sh
./deploy/scripts/verify.sh targets     # → 06-targets.txt
```
Console: **EC2** → left menu **Target Groups** → `shiphub-api` → **Targets** tab → **healthy**. 📸 → `06-targets.png`.

### Step 20. Readiness shows every database (You)
```sh
./deploy/scripts/verify.sh ready       # → 07-ready.txt
```
It shows three things:
- the api's `/health/ready` through the ALB, with postgres, mongo and sqs `up`
- `tracking-api` and `carrier`, called from a short probe task inside the VPC (they are not public)
- each service's `Connected to PostgreSQL` log line with `tls: TLSv1.3`

### Step 21. Internal paths are blocked from outside (You)
```sh
./deploy/scripts/verify.sh internal    # → 08-internal-blocked.txt
```
- `/internal*` and `/metrics*` return `404` through the ALB, for both GET and POST.
- The tasks' own public IPs do not answer at all, because their security group allows only the ALB.

### Step 22. One journey through every service (You)
```sh
./deploy/scripts/verify.sh journey     # → 09-journey.txt, and the ID in correlation-id.txt
```
1. The admin creates an order.
2. The seller buys a MOCK_EXPRESS label: api → carrier, the label goes to S3, and events go to SQS.
3. The tracking-worker stores the history, and the api reads it from tracking-api.
4. The carrier-worker sends a status webhook to the api, and the api-worker processes it.

The journey takes about 1–5 minutes. No password or token is printed.

### Step 23. CloudWatch Logs Insights: one ID across every service (You)
```sh
./deploy/scripts/verify.sh logs        # → 10-logs-insights.txt, with lines per log group
```
Do it once in the Console too, for the screenshot:
1. **CloudWatch** → **Logs** → **Logs Insights**.
2. Select the 6 log groups: `/shiphub/api`, `/shiphub/api-worker`, `/shiphub/tracking-api`, `/shiphub/tracking-worker`,
   `/shiphub/carrier` and `/shiphub/carrier-worker`.
3. Time range: **Last 1 hour**.
4. Paste this query, with the ID from `evidence/day-41/correlation-id.txt`:
   ```
   fields @timestamp, @log, service, event, message, @message
   | filter correlationId = "day41-..." or @message like "day41-..."
   | sort @timestamp asc
   | limit 500
   ```
5. **Run query**. 📸 → `10-logs-insights.png`. Mask the account ID in the `@log` column.

### Step 24. AWS metrics baseline (You)
```sh
./deploy/scripts/verify.sh metrics     # → 11-metrics-baseline.md
```
It averages the last 30 minutes for:
- each ECS service: `CPUUtilization` and `MemoryUtilization`
- the ALB: `RequestCount`, `TargetResponseTime` and 5XX errors
- both SQS queues: messages sent, visible and age

Run it after the journey, so there is traffic. 📸 one graph from **CloudWatch → Metrics → All metrics**.

---

## Phase 5: Break it on purpose, then tear down (about 1 h)

### Step 25. Break one thing (You)
```sh
./deploy/scripts/deploy.sh break-ssm 2>&1 | tee evidence/day-41/12-break.txt
```
1. The script registers an api revision that reads `/shiphub/prod/api/jwt-secret-TYPO`, a parameter that does not exist,
   and rolls the api onto it. The old task keeps serving traffic the whole time.
2. It prints the ECS service events as they arrive. The new tasks cannot start, and after a few failures the circuit breaker
   marks the deployment `FAILED` and rolls back. This takes about 5–10 min.
3. Finally it prints the task's **Stopped reason**, the real AWS message, which looks like
   `ResourceInitializationError: unable to pull secrets or registry auth: ... ParameterNotFound`.
   In the Console: **ECS → shiphub → api → Tasks** → filter **Stopped** → the task → **Stopped reason**. 📸 → `12-break.png`.
4. Fix it, which puts the good revision back and deregisters the broken one:
   ```sh
   ./deploy/scripts/deploy.sh fix-ssm
   ```
5. Write `12-break.md`:
   - what you broke
   - the exact message
   - where you found it (menu path)
   - why it happened (the execution role asked SSM for a name that does not exist)
   - the fix
   - how long it took

### Step 26. Tear down (You)
```sh
./deploy/scripts/teardown.sh           # asks you to type: delete
```
The order:
1. the 6 services
2. any task still running
3. the task definitions (deregistered)
4. the stack: ALB, RDS without a final snapshot, ECR with its images, the log groups, roles, Cloud Map and VPC (about 10 min)
5. the SSM parameters you created by hand

Then in the Atlas UI, **Terminate** the M0 cluster (optional, it is free).

### Step 27. Prove nothing billed per hour is left (You)
```sh
./deploy/scripts/verify.sh nothing-left   # → 13-teardown.txt, PASS/FAIL per line
```
It checks, in `ap-southeast-2`:
- the stack is gone
- no ECS cluster or task
- no load balancer
- no RDS instance
- no NAT gateway
- no Elastic IP
- no network interface with a public IPv4
- no `shiphub` ECR repository
- no Cloud Map namespace
- no `/shiphub/prod` parameter

📸 **CloudFormation** (filter: Deleted) → `13-teardown.png`. Write down the end time.

### Step 28. Cost per hour (You)
- **Billed per hour** (from ADR 003): Fargate vCPU and memory per task, public IPv4 at $0.005/h each, ALB at about $0.0252/h plus LCU, RDS `db.t4g.micro` at about $0.025/h. The expected total is about $0.20/h.
- **Measured** (the next day): **Billing → Cost Explorer** → Date range: today → Group by **Service** → Granularity **Daily**.
  Divide the total by the hours between steps 13 and 27 (see `timings.log`).
📸 → `14-cost.png`.

---

## Phase 6: Submit (about 30 min)

### Step 29. Fill in the runbook (You)
In `evidence/day-41/runbook.md`, write the start and end time of every step and any problems you hit.

### Step 30. Check for leaked secrets (You)
```sh
git diff main --stat
grep -rnE "$AWS_ACCOUNT_ID|mongodb\+srv://|BEGIN (RSA )?PRIVATE|AKIA[0-9A-Z]{16}" evidence deploy infra || echo "clean"
```
Open every screenshot and check that the account ID is masked.

### Step 31. Open the PR (You)
```sh
git add evidence/day-41 deploy infra
git commit -m "docs(day-41): deploy evidence and runbook"
git push
```
On **GitHub → Pull requests → New**, choose `day-41` → `main`. Paste `evidence/day-41/PR.md` as the description
and wait for CI to pass. **Make sure step 26 is done before you go to sleep.**
