# ShipHub recipes

Step-by-step procedures for routine work. For incidents use [RUNBOOK.md](RUNBOOK.md).
Every recipe runs from the repository root with an AWS CLI login
(see [RUNBOOK.md, access](RUNBOOK.md#access-you-need)). Every script masks the account ID in its output and
writes evidence when `EVIDENCE` is set (`export EVIDENCE=$PWD/evidence/<day>`).

The durations are real: Day 42 and Day 43 runs in ap-southeast-2 (`evidence/day-42/timings.log`,
`evidence/day-43/timings.log`), unless marked as an estimate.

"Alarms it sets off" says what you should see in the alarm emails. An alarm that fires and is not listed
is a finding: open the runbook section and find out why.

| Recipe | Takes | Alarms it sets off |
|---|---|---|
| [Start the environment](#start-the-environment) | about 25 to 35 min | none if done in order; one OK email per alarm when the alarms are created |
| [Deploy](#deploy) | about 6 to 15 min | none |
| [Roll back](#roll-back) | about 3.5 min per service (rehearsed on Day 44: 209 s back, 209 s forward) | none |
| [Rotate one secret](#rotate-one-secret) | about 5 min | none (sellers have to log in again) |
| [Tear down](#tear-down) | about 5 to 6 min, then 20 s to check | `shiphub-service-no-healthy-task`, `shiphub-api-no-healthy-target`, `shiphub-telemetry-missing` (ALARM, no OK: they are deleted) |

## Start the environment

Billing starts with the stack (RDS, ALB, Fargate tasks). Delete it the same day. Set `LABELS_BUCKET` to the name of the existing labels bucket first.

1. Check the login and the tools (11 s):
   ```bash
   ./deploy/scripts/deploy.sh preflight
   ```
2. Create the SecureString parameters (about 5 min by hand). Each value is either generated or typed
   without being shown, and never printed. Names: [RUNBOOK.md, access](RUNBOOK.md#access-you-need).
   ```bash
   put() { aws ssm put-parameter --name "$1" --type SecureString --value "$2" --overwrite >/dev/null && echo "ok $1"; }
   put /shiphub/prod/api/jwt-secret "$(openssl rand -hex 32)"
   read -rsp 'MongoDB URI: ' v && echo && put /shiphub/prod/mongodb/uri "$v"; unset v
   ```
   Repeat for every SecureString in the table. Never write a value into a file in the repository.
3. Create the main stack (about 7 min for the resources, RDS is most of it; 15 min in total with waiting):
   ```bash
   aws cloudformation deploy --stack-name shiphub --template-file infra/shiphub.yml --capabilities CAPABILITY_NAMED_IAM --tags Project=shiphub --parameter-overrides LabelsBucketName="$LABELS_BUCKET" WebOrigin=https://shiphub-web.invalid
   ```
4. Build, register, migrate, start the services and seed the demo data
   (build 2 min cached, 6 min the first time; register 20 s; migrate 3 min; services 3 to 5 min; seed 1 min):
   ```bash
   ./deploy/scripts/deploy.sh all
   ```
5. Create the observability stack after the services run, so the no-task alarms do not fire on an empty cluster (about 1 min):
   ```bash
   aws cloudformation deploy --stack-name shiphub-observability --template-file infra/observability.yml --capabilities CAPABILITY_NAMED_IAM --tags Project=shiphub
   ```
6. The long-lived stack `shiphub-alarms` (queue alarms and the SNS topic) normally already exists. Check it:
   ```bash
   aws cloudformation describe-stacks --stack-name shiphub-alarms --query 'Stacks[0].StackStatus' --output text
   ```
7. Check every level (about 4 min):
   ```bash
   ./deploy/scripts/verify.sh all
   ```

**Alarms it sets off:** none. The 4 new alarms start in INSUFFICIENT_DATA and turn OK within 2 to 3 minutes,
which sends one OK email each. If you create the observability stack before step 4, expect
`shiphub-service-no-healthy-task`, `shiphub-api-no-healthy-target` and `shiphub-telemetry-missing` to fire until the services are up.

## Deploy

A new commit, same infrastructure. Every service is rolled with minimum healthy 100 %, so the old task keeps
serving until the new one is healthy.

1. Commit first: the image is tagged by the commit, and the scripts refuse uncommitted changes.
2. Check the plan offline:
   ```bash
   npm run deploy:check
   ```
3. Build, register, migrate and roll the services (build 1 to 6 min; the rest 6 to 9 min):
   ```bash
   ./deploy/scripts/deploy.sh build
   ./deploy/scripts/deploy.sh register
   ./deploy/scripts/deploy.sh migrate
   ./deploy/scripts/deploy.sh services
   ```
4. Verify (about 4 min):
   ```bash
   ./deploy/scripts/verify.sh all
   ```

If the infrastructure changed, run the `aws cloudformation deploy` of step 3 (and 5 if `infra/observability.yml` changed)
of [Start](#start-the-environment) before step 3 here.

**Alarms it sets off:** none. A 5xx during the rollout or a no-task alarm means the new revision failed its health check: [roll back](#roll-back).

## Roll back

Puts one service back on the previous ACTIVE task definition revision (the previous image), and waits for the rollout to finish.
Migrations are not undone: the previous image must work with the current schema (write migrations that only add).

1. See what every service runs:
   ```bash
   ./deploy/scripts/verify.sh services
   ```
2. Roll back one service, to the revision before the current one (about 3.5 min, most of it the rollout; rehearsed on Day 44:
   `rollback api-worker 8` 209 s, `rollback api-worker 9` 209 s, `evidence/day-44/10-rollback.txt`):
   ```bash
   ./deploy/scripts/deploy.sh rollback api
   ```
   Or to a given revision: `./deploy/scripts/deploy.sh rollback api 12`. The script prints the image commit it now runs
   and the command to roll forward again.
3. Verify the commit it printed (about 4 min):
   ```bash
   GIT_SHA=<printed sha> ./deploy/scripts/verify.sh all
   ```
4. Write down that the service runs an older commit than `main`; the next deploy brings it back in line.

**Alarms it sets off:** none (the old task serves until the rolled-back one is healthy).

## Move the alarms between stacks (done once, Day 44)

Updating a running `shiphub` stack to a template without the healthy-task Lambda, then creating
`shiphub-observability`, took 3 min: update 06:33:09 to 06:34:06 (57 s, most of it deleting the moved resources), create 06:34:14 to 06:36:09 (1 min 55 s) (`evidence/day-44/04-stack-update.txt`, `06-observability.txt`).

**Alarms it sets off:** `shiphub-service-no-healthy-task` once. The old Lambda is deleted in the update's cleanup and the
new one publishes its first count about 3 minutes later; missing data is breaching, so the alarm went
INSUFFICIENT_DATA -> ALARM at 06:35:28 and back to OK at 06:37:27 (`evidence/day-44/05-handover-alarm-ok-email.txt`).
Expected, not an outage: check `./deploy/scripts/verify.sh services` and wait for the OK.

## Rotate one secret

Example: `/shiphub/prod/api/jwt-secret`. The value is generated and written straight to SSM; it is never shown,
echoed or stored in a file. ECS reads secrets when a task starts, so the services that use it need a new deployment.

1. Write a new value (a few seconds):
   ```bash
   aws ssm put-parameter --name /shiphub/prod/api/jwt-secret --type SecureString --value "$(openssl rand -hex 32)" --overwrite --query Version --output text
   ```
   It prints only the new parameter version.
2. Start new tasks for every service that reads it, here api and api-worker (about 3 to 5 min):
   ```bash
   aws ecs update-service --cluster shiphub --service api --force-new-deployment --query 'service.deployments[0].rolloutState' --output text
   aws ecs update-service --cluster shiphub --service api-worker --force-new-deployment --query 'service.deployments[0].rolloutState' --output text
   aws ecs wait services-stable --cluster shiphub --services api api-worker
   ```
3. Verify (about 4 min). The journey logs in again, so it proves the new secret signs and checks sessions:
   ```bash
   ./deploy/scripts/verify.sh all
   ```

For a secret shared with other services, the "Used by" column of [RUNBOOK.md, access](RUNBOOK.md#access-you-need) lists every
service to restart. `/shiphub/prod/postgres/root-password` is also the RDS master password, so rotating it needs the database changed too;
that has not been rehearsed and is not covered here.

**Alarms it sets off:** none. Every seller session signed with the old secret stops working (401, not 5xx), so sellers log in again.

## Tear down

Deletes everything billed by the hour. Kept: the SQS queues, the stack `shiphub-alarms`, the Budget alert, the S3 labels bucket.

1. Delete, in order: services, tasks, task definitions, the observability stack, the main stack (RDS takes 5 to 10 min), the SecureString parameters
   (252 to 278 s in total on Days 42 and 43):
   ```bash
   ./deploy/scripts/teardown.sh --yes
   ```
2. Check that nothing billed per hour is left (20 s); every line must be 0:
   ```bash
   ./deploy/scripts/verify.sh nothing-left
   ```

**Alarms it sets off:** the services go first, so `shiphub-service-no-healthy-task`, `shiphub-api-no-healthy-target` and
`shiphub-telemetry-missing` can reach ALARM (2 to 3 min) before the observability stack deletes them. Their ALARM emails are expected;
no OK email follows. The queue alarms in `shiphub-alarms` stay OK.
