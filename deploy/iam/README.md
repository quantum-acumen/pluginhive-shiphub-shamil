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
| `shiphub-api-task` | api | `task-role-api.json` | `sqs:SendMessage` + `GetQueueAttributes` on both queues; `s3:PutObject` + `GetObject` on the labels bucket | `queues/shipment-webhook.queue.js` publishes every event to both queues; `services/health.service.js` checks them; `utils/shipment-label.util.js` stores labels |
| `shiphub-api-worker-task` | api-worker | `task-role-api-worker.json` | receive, delete, change visibility, attributes on `shiphub-shipment-webhook` | `queues/tracking-result.queue.js` |
| `shiphub-tracking-api-task` | tracking-api | `task-role-tracking-api.json` | `sqs:GetQueueAttributes` on `shiphub-shipment-tracking` | readiness check (`lib/health-checks.js`) |
| `shiphub-tracking-worker-task` | tracking-worker | `task-role-tracking-worker.json` | receive, delete, change visibility, attributes on `shiphub-shipment-tracking` | `queues/tracking-event.queue.js` |
| `shiphub-carrier-task` | carrier, carrier-worker | **no policy** | nothing | the mock carrier makes no AWS calls |
| `shiphub-migrate-task` | all 3 migrations | **no policy** | nothing | migrations only talk to the databases |

A role with no policy still has to exist: it makes the "two roles" rule hold
everywhere, and if code starts calling AWS it gets `AccessDenied` in the logs
instead of silently using broader credentials.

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
