# Day 44: alarms in code, a runbook a stranger can follow, recipes, production readiness

## Summary

ShipHub was deployed from infrastructure code on 2026-12-24, with the AWS Budget alert kept, and verified first.
The Day 43 stack was **updated in place** to the Day 44 templates, then `verify.sh all` passed on all four
levels (`15-post-deploy.txt`). Every alarm is now in code and has both an OK action and an ALARM action. One alarm
fires when any service has no healthy task, and it was timed by scaling a service to 0. Rollback and teardown were
rehearsed on AWS. The account ID and the email address are masked in all evidence.

- **Alarms, all in code** (`infra/observability.yml`, new stack `shiphub-observability`; `infra/cloudwatch/alarms.yml`, stack `shiphub-alarms`):
  - The healthy-task Lambda, 4 alarms and the dashboard moved out of `infra/shiphub.yml`. Its template is now 28,691
    bytes, well under the 51,200-byte limit, and it exports the cluster, the ALB and the target group.
  - **8 alarms, each with 1 ALARM action and 1 OK action** (`08-alarms.txt`).
  - Every alarm in the account is one of these 8, so none was made by hand and nothing needed moving (`08-all-alarm-names.txt`).
  - The SNS topic `shiphub-alarms` now has a confirmed email subscription. The address is typed at deploy time and
    never committed.
- **New: `shiphub-service-no-healthy-task`.** It counts ECS HEALTHY tasks for all six services (`FILL(…,0)` on each),
  treats missing data as breaching, and fires when the service with the fewest healthy tasks has had fewer than 1
  for 2 minutes.
- **Runbook** (`docs/RUNBOOK.md`):
  - access, and the first five minutes of any incident;
  - every dashboard widget, with its normal value and when to worry;
  - one section per alarm, each with 5 parts: **What it means**, **Who is hurt**, **When it is expected**,
    **Steps** (numbered commands) and **Fixed when**.
- **Every alarm description starts with its runbook section and its first command**, for example
  `Runbook: docs/RUNBOOK.md#shiphub-service-no-healthy-task. First: ./deploy/scripts/verify.sh services`.
  `npm run docs:check` (`deploy/scripts/check-runbook.mjs`) fails CI when a description and its section disagree,
  or when a section's command does not exist. It runs in `.github/workflows/ci.yml` and has its own tests (37 pass).
- **Recipes** (`docs/RECIPES.md`): start, deploy, roll back, rotate one secret and tear down. Each has real durations
  and the alarms it sets off, plus a new recipe for moving the alarms between stacks.
- **Production readiness** (`docs/PRODUCTION-READINESS.md`):
  - 8 areas, with every line marked Ready, Partial or Not yet, and evidence for each;
  - the blockers are marked;
  - a two-sentence verdict.
- **README "Start here"**: one table pointing to the right document for each need.
- `deploy.sh rollback <service> [revision]`. `teardown.sh` and `verify.sh nothing-left` know the observability stack.

## Deployed from code, verified first

| Step | Result | Evidence |
|---|---|---|
| Offline checks (`deploy:check`, `deploy:check:test`, `docs:check`) | pass: 8 alarms, 8 sections, every command exists | `01-offline-checks.txt` |
| `shiphub-alarms` with the alarm email | UPDATE_COMPLETE, subscription confirmed | (address not recorded) |
| `shiphub` updated to the Day 44 template | UPDATE_COMPLETE, 06:33:09 to 06:34:06 (57 s) | `04-stack-update.txt` |
| `shiphub-observability` created | CREATE_COMPLETE, 06:34:14 to 06:36:09 (1 min 55 s) | `06-observability.txt` |
| `verify.sh all` | all four levels PASS | `05-services.txt` … `15-post-deploy.txt` |

**One alarm fired during the move, and it was expected.** The stack update deleted the old Lambda at 06:33 in its
cleanup, and the new one first published at 06:36. The missing minutes counted as breaching, so
`shiphub-service-no-healthy-task` went to ALARM at 06:35:28 and back to OK at 06:37:27 (`05-handover-alarm-ok-email.txt`).
This is now in `docs/RECIPES.md` ("Move the alarms between stacks").

## Every alarm, with its actions and runbook section

```
alarm  name                                        ok  runbook (first words)                                          state
  1    shiphub-api-5xx                              1  Runbook: docs/RUNBOOK.md#shiphub-api-5xx. First: `./deploy/scripts/verify.sh ready`            OK
  1    shiphub-api-no-healthy-target                1  Runbook: docs/RUNBOOK.md#shiphub-api-no-healthy-target. First: `./deploy/scripts/verify.sh targets` OK
  1    shiphub-service-no-healthy-task              1  Runbook: docs/RUNBOOK.md#shiphub-service-no-healthy-task. First: `./deploy/scripts/verify.sh services` OK
  1    shiphub-telemetry-missing                    1  Runbook: docs/RUNBOOK.md#shiphub-telemetry-missing. First: `aws logs tail /shiphub/otel-collector --since 15m` OK
  1    shiphub-tracking-dlq-not-empty               1  Runbook: docs/RUNBOOK.md#shiphub-tracking-dlq-not-empty. First: `aws sqs get-queue-attributes …`  OK
  1    shiphub-tracking-queue-depth-high            1  Runbook: docs/RUNBOOK.md#shiphub-tracking-queue-depth-high. First: `./deploy/scripts/verify.sh services` OK
  1    shiphub-tracking-queue-oldest-message-old    1  Runbook: docs/RUNBOOK.md#shiphub-tracking-queue-oldest-message-old. First: `./deploy/scripts/verify.sh services` OK
  1    shiphub-webhook-dlq-not-empty                1  Runbook: docs/RUNBOOK.md#shiphub-webhook-dlq-not-empty. First: `aws sqs get-queue-attributes …`  OK
```

The full table is in `08-alarms.txt`.

## Drill: a service with no running task at all

`carrier-worker` was scaled to 0 on purpose. No customer request waits on it for a few minutes. The drill was timed
from the ECS events and the alarm history (`09-no-task-drill.txt`, `09-drill-emails.txt`):

| UTC | event |
|---|---|
| 06:43:51 | desired count 0 |
| 06:43:55 | ECS stopped the task |
| **06:46:28** | **`shiphub-service-no-healthy-task` OK -> ALARM: 2 min 33 s after the task stopped**; ALARM email |
| 06:46:46 | desired count back to 1, ECS started a task |
| 06:47:30 | `shiphub-telemetry-missing` OK -> ALARM (5 of 6 collectors reporting for 3 minutes); email |
| 06:47:45 | carrier-worker steady |
| **06:49:28** | **`shiphub-service-no-healthy-task` ALARM -> OK: 1 min 43 s after the task was healthy**; OK email |
| 06:49:30 | `shiphub-telemetry-missing` ALARM -> OK; email |

The 2 min 33 s is the Lambda's 1-minute schedule plus 2 periods of 60 s. `verify.sh services` passed afterwards.
**Changes made by hand during the drill:** carrier-worker's desired count went to 0 and back to 1. Git says 1, so
nothing needs to be brought back in line.

## Rollback rehearsal

`deploy.sh rollback api-worker 8` took the api-worker from revision 9 back to revision 8 in **209 s**. Revision 8 is
the same image, `ac859f6`, with the Day 38 delay that Day 43 removed. `deploy.sh rollback api-worker 9` rolled
forward again in **209 s** (`10-rollback.txt`). The service was steady both times, and `verify.sh all` passed
afterwards. The rehearsal was also used to rerun the Day 43 before/after on the same data. Git and AWS agree
again: the api-worker runs revision 9, which `deploy/task-definitions/api-worker.json` describes.

## Teardown rehearsal

`./deploy/scripts/teardown.sh --yes` took **307 s** (07:38:22Z to 07:43:29Z). It deleted the services, the tasks, the task definitions, the `shiphub-observability` stack, the `shiphub` stack and the SecureString parameters. The `shiphub` stack was deleted at 07:43:05Z. `verify.sh nothing-left` passed on all 14 lines at 07:43:31Z: both stacks deleted, and 0 clusters, tasks, load balancers, RDS instances, NAT gateways, Elastic IPs, public network interfaces, `shiphub-*` ECR repositories, Lambdas and EventBridge rules, plus no Cloud Map namespace and no `/shiphub/prod` parameters (`13-teardown.txt`, `13-nothing-left.txt`). CloudFormation shows `shiphub` (created 03:37:22Z, deleted 07:41:17Z) and `shiphub-observability` as DELETE_COMPLETE (`13-stacks-deleted.png`, with the account ID blacked out). Kept on purpose, and not billed by the hour: `shiphub-alarms`, the SQS queues and the labels bucket. The services went first, so the no-task alarms could reach ALARM before their stack was deleted, as `docs/RECIPES.md#tear-down` says.

## Not done: the peer test

No one other than the author has followed a runbook section yet, so the objective "a peer follows one runbook
section" is **not met**. `docs/PRODUCTION-READINESS.md` says "Not yet". The procedure is ready
(`deploy/DAY-44-GUIDE.md` step 11):

1. Give the peer `docs/RUNBOOK.md` and only the ALARM email of a no-task drill.
2. They follow "The first five minutes", then `#shiphub-service-no-healthy-task`.
3. Record every place they stop or ask, with times.
4. Change the runbook for each one, and commit with "found by <peer>".

## Production readiness

`docs/PRODUCTION-READINESS.md` counts **28 Ready, 7 Partial, 15 Not yet** out of 50 lines. There are 7 blockers: 6 are Not yet, and 1 is Partial (one person receives the alarms, with no rota). The verdict:

> ShipHub is not ready for real users: the web app is not deployed, there are no tested backups, one task in one zone
> and one region serves everything, the public endpoint has no HTTPS, MongoDB Atlas is open to the internet and an old
> database password still needs rotating.
> It is ready as a well-documented, observable single-region staging environment that one person can deploy, verify,
> roll back and tear down from code in under an hour.

## Checks

`npm run deploy:check`, `npm run deploy:check:test` (37 pass) and `npm run docs:check` pass (`01-offline-checks.txt`).
Day 44 changes no application code. On the merged Day 43 code, lint and the api, tracking and carrier tests pass
(`evidence/day-43/local-checks.txt`). CI runs all of these (`.github/workflows/ci.yml`).
