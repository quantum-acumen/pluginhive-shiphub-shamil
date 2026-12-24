# IAM: two roles per task, no access keys

Every ECS task gets **two different roles**. `npm run deploy:check` fails if a
task definition uses the same role for both.

| Role | Who uses it | What it may do | Files |
|---|---|---|---|
| **Execution role** `shiphub-ecs-execution` | The ECS agent, **before** our code starts | Pull `shiphub-*` images from ECR, read `/shiphub/prod/*` parameters (and decrypt them with the SSM KMS key), write to `/shiphub/*` log groups | `execution-role-trust.json`, `execution-role-policy.json` |
| **Task role** (one per service) | **Our code**, through the AWS SDK's default credential chain | Only the AWS calls that service makes | `task-role-trust.json` + the policy below |

## Task roles and what the code calls

Found by searching the code for AWS SDK commands
(`SendMessageCommand`, `ReceiveMessageCommand`, `PutObjectCommand`, …):

| Task role | Used by | Policy | Allows | Why |
|---|---|---|---|---|
| `shiphub-api-task` | api | `task-role-api.json` | `sqs:SendMessage` + `GetQueueAttributes` on both queues; `s3:PutObject` + `GetObject` on the labels bucket | `modules/shipments/webhooks/shipment-webhook.queue.js` publishes every event to both queues; `modules/health/health.service.js` checks them; `modules/shipments/labels/shipment-label.util.js` stores labels |
| `shiphub-api-worker-task` | api-worker | `task-role-api-worker.json` | receive, delete, change visibility, attributes on `shiphub-queue` | `modules/shipments/tracking/tracking-result.queue.js` |
| `shiphub-tracking-api-task` | tracking-api | `task-role-tracking-api.json` | `sqs:GetQueueAttributes` on `tracking-result-queue` | readiness check (`lib/health-checks.js`) |
| `shiphub-tracking-worker-task` | tracking-worker | `task-role-tracking-worker.json` | receive, delete, change visibility, attributes on `tracking-result-queue` | `queues/tracking-event.queue.js` |
| `shiphub-carrier-task` | carrier | **no policy** | nothing | the mock carrier API makes no AWS calls (the S3 packages in its `package.json` are not imported by `src/`) |
| `shiphub-carrier-worker-task` | carrier-worker | **no policy** | nothing | the tracking and webhook workers only use PostgreSQL and HTTP |
| `shiphub-migrate-task` | all 3 migrations | **no policy** | nothing | migrations only talk to the databases |

Every long-running service has its **own** task role, even when two of them
have the same (empty) permissions: a permission added for one service later
never reaches another. `npm run deploy:check` fails if two services or
workers share a task role (the three one-off migrations share
`shiphub-migrate-task`).

A role with no policy still has to exist: it makes the "two roles" rule hold
everywhere, and if code starts calling AWS it gets `AccessDenied` in the logs
instead of silently using broader credentials.

## Telemetry (Day 42): one managed policy on the task roles

Each service task runs an ADOT collector sidecar (`deploy/otel`). The
collector runs **inside the task**, so it uses the **task role**, never the
execution role. The managed policy `shiphub-telemetry`
(`telemetry-policy.json`, created and attached by `infra/shiphub.yml`) is
attached to the six service roles. The three migration tasks run no collector
and do not get it.

| Allows | On | Why |
|---|---|---|
| `xray:PutTraceSegments`, `PutTelemetryRecords`, `GetSamplingRules`, `GetSamplingTargets` | `*` (X-Ray has no resource-level permissions for these) | the `awsxray` exporter sends spans |
| `logs:CreateLogStream`, `PutLogEvents`, `DescribeLogStreams` | `/shiphub/metrics` only | the `awsemf` exporter writes the metric lines; it cannot touch the services' log groups |

Detaching the policy from one role silences only that service's telemetry
(Day 42, break 3). The service keeps running: the sidecar is not essential.

## No access keys anywhere

- **In AWS:** the SDK gets temporary credentials for the task role from the
  ECS container credentials endpoint. In production the services' config
  **refuses to start** if `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` is set
  (`shiphub-api/tests/config-production.test.js`).
- **In CI:** GitHub Actions exchanges its OIDC token for the role
  `shiphub-github-deploy` (`github-oidc-trust.json`, `github-deploy-policy.json`).
  The trust policy only accepts this repository's `production` environment. The
  policy may push `shiphub-*` images, register task definitions, run tasks and
  update services in the `shiphub` cluster, and pass **only** ShipHub roles to
  ECS.
- **On a laptop:** nothing changes. The compose stack still reads the developer's
  keys from `secrets/aws_*` (gitignored) to reach the real SQS queues.

## Placeholders

`${AWS_ACCOUNT_ID}`, `${AWS_REGION}`, `${LABELS_BUCKET}` and `${GITHUB_REPO}`
(`owner/repo`) are filled in when the roles are created on Day 41, e.g.:

```sh
export AWS_ACCOUNT_ID=... AWS_REGION=ap-southeast-2
envsubst < deploy/iam/execution-role-policy.json > /tmp/policy.json
aws iam create-role --role-name shiphub-ecs-execution \
  --assume-role-policy-document file://deploy/iam/execution-role-trust.json
aws iam put-role-policy --role-name shiphub-ecs-execution \
  --policy-name shiphub-ecs-execution --policy-document file:///tmp/policy.json
```
