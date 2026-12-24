# ShipHub production readiness

Status on 2026-12-24, branch `day-44`. Every line is **Ready**, **Partial** or **Not yet**, with evidence
someone else can check: a file in this repository, a command, or an evidence file under `evidence/`.
Lines marked 🚫 **Blocker** must be Ready before real users are let in.
The live checks are from the Day 43/44 run on 2026-12-24; their evidence is in `evidence/day-44/`.

## 1. Ownership and documentation

| Item | Status | Evidence |
|---|---|---|
| A named owner for the service and for each alarm email | Partial | one person (the author) owns everything; no second person or rota. `git log --format=%an \| sort -u` |
| Start-here page for a newcomer | Ready | `README.md`, section "Start here" |
| Runbook: access, first five minutes, every dashboard widget, one section per alarm | Ready | `docs/RUNBOOK.md`; `npm run docs:check` passes in CI (`.github/workflows/ci.yml`, step "Check the runbook against the alarms") |
| Routine procedures with durations and the alarms they set off | Ready | `docs/RECIPES.md`; durations from `evidence/day-42/` and `evidence/day-43/timings.log` |
| Runbook followed by someone other than its author | Not yet: pending the peer test | findings to go in `evidence/day-44/11-peer-test.md` |
| Architecture decisions written down | Ready | `docs/adr/` (3 ADRs) |

## 2. Build, deploy and roll back

| Item | Status | Evidence |
|---|---|---|
| CI runs lint, unit, contract and E2E tests and the build on every pull request | Ready | `.github/workflows/ci.yml` |
| The deploy plan is checked offline before any deploy | Ready | `npm run deploy:check`, `npm run deploy:check:test` (`deploy/scripts/check-deploy-plan.mjs`) |
| Infrastructure is code; nothing in the stacks made by hand | Ready | `infra/shiphub.yml`, `infra/observability.yml`, `infra/cloudwatch/alarms.yml`; drift `IN_SYNC` in `evidence/day-42/break-1/` |
| One-command deploy, image tagged by commit, rollout with minimum healthy 100 % | Ready | `deploy/scripts/deploy.sh all`, `deploy/services/*.json`; `evidence/day-42/05-services.txt` |
| Roll back one service to the previous image | Ready | rehearsed on AWS: `deploy.sh rollback api-worker 8` then forward to 9, 209 s each, service steady both times (`evidence/day-44/10-rollback.txt`) |
| Migrations can be rolled back | Not yet | migrations only go forward; a rollback relies on the previous image working with the newer schema |
| Deploys happen from CI, not from a laptop | Partial | `.github/workflows/deploy.yml` deploys after green CI on `main` with OIDC (no stored keys), but it is switched off (`DEPLOY_ENABLED` not `true`) because the environment is created and deleted each day; every real deploy so far ran from the author's machine |
| 🚫 **Blocker:** the web app (seller UI) is deployed | Not yet | only the API and its services run on AWS; `WebOrigin=https://shiphub-web.invalid` in the deploy command (`docs/RECIPES.md`) |

## 3. Observability

| Item | Status | Evidence |
|---|---|---|
| Logs from all six services in CloudWatch, with a correlation ID | Ready | `/shiphub/<service>` log groups in `infra/shiphub.yml`; `evidence/day-42/correlation-id.txt` |
| Traces across services in X-Ray | Ready | `evidence/day-42/honesty-traces/`, `./deploy/scripts/verify.sh telemetry` |
| Business and system metrics on one dashboard | Ready | dashboard `shiphub` in `infra/observability.yml`; `evidence/day-42/dashboard-*.png` |
| Real ECS healthy-task count for every service | Ready | Lambda `shiphub-healthy-tasks` in `infra/observability.yml`; `evidence/day-42/dashboard-healthy-tasks-dip.png` |
| Each widget has a normal value and a "worry when" | Ready | `docs/RUNBOOK.md`, section "The dashboard" |
| Dashboard and alarms deployed from code today | Ready | `shiphub` updated and `shiphub-observability` created from `infra/` (`evidence/day-44/04-stack-update.txt`, `06-observability.txt`), then `verify.sh all` PASS (`15-post-deploy.txt`) |

## 4. Alerting

| Item | Status | Evidence |
|---|---|---|
| Every alarm in code, none made by hand | Ready | 8 alarms: 4 in `infra/observability.yml`, 4 in `infra/cloudwatch/alarms.yml`; the live list shows exactly these 8, none made by hand (`evidence/day-44/08-all-alarm-names.txt`) |
| Every alarm has both an ALARM and an OK action | Ready | `AlarmActions` and `OKActions` on all 8, checked live (`evidence/day-44/08-alarms.txt`); OK and ALARM emails received (`09-drill-emails.txt`) |
| Every alarm description names its runbook section and first command, checked in CI | Ready | `deploy/scripts/check-runbook.mjs`, `deploy/scripts/check-runbook.test.mjs` |
| An alarm fires when a service has no running task | Ready | `shiphub-service-no-healthy-task` (missing data is breaching). Drill: carrier-worker scaled to 0, ALARM 2 min 33 s after the task stopped, OK 1 min 43 s after it was healthy again (`evidence/day-44/09-no-task-drill.txt`, `09-drill-emails.txt`) |
| 🚫 **Blocker:** a person actually receives the alarms | Partial | one confirmed email address now receives ALARM and OK (`evidence/day-44/09-drill-emails.txt`); still one person, no phone paging, no rota, so an alarm at night waits until morning |
| Alarm on database health (CPU, storage, connections) | Not yet | RDS is watched only by hand: `./deploy/scripts/verify.sh metrics` |
| Alarm on latency | Not yet | latency is on the dashboard only |

## 5. Capacity and reliability

| Item | Status | Evidence |
|---|---|---|
| Load measured from inside the region | Partial | Day 43 smoke from Fargate: rates p95 204 ms (31 requests), webhooks p95 59 ms at 1.2/s, 0 % failed (`evidence/day-43/`); a full load test with more than one task was not run |
| Headroom known | Partial | api CPU 10.7 % and memory 15 % at smoke load; RDS CPU 5 %; the breaking point is not known |
| 🚫 **Blocker:** more than one task per service, more than one zone | Not yet | `desiredCount: 1` in `deploy/services/*.json`; RDS `MultiAZ: false` (`infra/shiphub.yml`). One task crash means 1 to 2 minutes of outage (`evidence/day-42/review-fix/`) |
| One region only | Not yet | everything runs in ap-southeast-2; no plan for a region outage |
| Auto scaling | Not yet | no scaling policy in `infra/shiphub.yml` |
| Failed messages kept and replayable | Ready | DLQs `shiphub-dlqueue` and `tracking-result-dlqueue`, their alarms and the redrive step in `docs/RUNBOOK.md` |

## 6. Data

| Item | Status | Evidence |
|---|---|---|
| 🚫 **Blocker:** database backups exist and a restore has been tested | Not yet | RDS `BackupRetentionPeriod: 0`, `DeletionPolicy: Delete` (`infra/shiphub.yml`, chosen for a same-day course environment); no Atlas backup tested; no restore ever done |
| Schema changes through migrations | Ready | `deploy.sh migrate`, `evidence/day-42/04-migrate.txt` |
| Data encrypted at rest | Ready | RDS `StorageEncrypted: true`; SSM SecureString; Atlas encrypts by default |
| Data retention and deletion rules | Not yet | log retention is set (`LogRetentionDays`); no rule for seller or buyer data |

## 7. Security

| Item | Status | Evidence |
|---|---|---|
| Secrets in SSM, not in code or images | Ready | `deploy/settings.md`; `npm run deploy:check` refuses plain-text secrets in task definitions |
| No secret printed by scripts or the runbook | Ready | `docs/RUNBOOK.md` uses no `--with-decryption`; scripts mask the account ID (`deploy/scripts/lib.sh`) |
| Least-privilege roles per service | Ready | one task role per service in `infra/shiphub.yml`; `evidence/day-42/break-1/` shows a removed permission is noticed |
| Database not reachable from the internet | Ready | RDS `PubliclyAccessible: false`, in private subnets |
| 🚫 **Blocker:** MongoDB Atlas reachable only from ShipHub | Not yet | the Atlas network access list allows `0.0.0.0/0` (set by hand in Atlas) |
| 🚫 **Blocker:** every secret that was ever written to a file is rotated | Not yet | the Atlas password was written in plain text in a local, uncommitted run sheet (Day 41). It must be rotated in Atlas and in `/shiphub/prod/mongodb/uri` |
| 🚫 **Blocker:** HTTPS on the public endpoint | Not yet | the ALB listener is `Protocol: HTTP` (`infra/shiphub.yml`); no certificate or domain |
| Images scanned | Partial | `ScanOnPush: true` on every ECR repository; nobody reads the findings and nothing blocks a deploy on them |
| Rotating a secret is a known procedure | Partial | `docs/RECIPES.md#rotate-one-secret`; not rehearsed on AWS yet |

## 8. Cost

| Item | Status | Evidence |
|---|---|---|
| Budget with an alert email | Ready | `evidence/day-42/budget.png`, `evidence/day-42/budget-alert-email.png` |
| Spending within the budget | Not yet | the Budget was exceeded (`evidence/day-42/budget-alert-email.png`) |
| Nothing billed per hour left after a run | Ready | `./deploy/scripts/verify.sh nothing-left` all 0 on Day 42 and again on 2026-12-24 after the Day 43/44 run: 14 lines PASS, teardown 307 s (`evidence/day-44/13-nothing-left.txt`); kept on purpose: SQS queues and the labels bucket (not billed per hour) |
| Cost of running it for real users known | Not yet | only same-day runs; no monthly estimate |

## Count

| Status | Lines |
|---|---|
| Ready | 28 |
| Partial | 7 (1 blocker: one person receives the alarms) |
| Not yet | 15 (6 blockers) |
| Total | 50 |

## Verdict

ShipHub is not ready for real users: the web app is not deployed, there are no tested backups, one task in one zone and one region serves everything, the public endpoint has no HTTPS, MongoDB Atlas is open to the internet and an old database password still needs rotating.
It is ready as a well-documented, observable single-region staging environment that one person can deploy, verify, roll back and tear down from code in under an hour.
