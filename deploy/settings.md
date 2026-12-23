# Settings: laptop vs AWS

Every setting whose value differs between `docker compose` on a laptop and ECS
in AWS. **Secret** values live only in SSM Parameter Store as `SecureString`;
the task definitions reference them **by name** (`"valueFrom": "/shiphub/prod/..."`)
and never contain a value. Addresses AWS creates (database endpoint, queue
URLs, bucket) are stored as plain `String` parameters so the task definitions
do not need to change when they are known.

**OPEN** = the value does not exist yet (the resource is created on Day 41).
Nobody guesses it; whoever creates the resource writes it to the parameter.

`npm run deploy:check` fails if a task definition uses a parameter name that is
not in this table.

## Secrets and AWS-created addresses (SSM Parameter Store)

| Variable | Laptop (compose) | AWS: SSM parameter name | Type | Used by | AWS value |
|---|---|---|---|---|---|
| `PGHOST` | `postgres` (compose service) | `/shiphub/prod/postgres/host` | String | api, api-worker, tracking-*, carrier-*, all migrations | `infra/shiphub.yml` writes the RDS endpoint |
| `PG_ROOT_PASS` | file `secrets/pg_root_pass` via `PG_ROOT_PASS_FILE` | `/shiphub/prod/postgres/root-password` | SecureString | same as above | new random hex value, created by hand **before** the stack; RDS reads it as its master password |
| `MONGODB_URI` | built from `MONGO_HOST=mongo` + `secrets/mongo_root_pass` | `/shiphub/prod/mongodb/uri` | SecureString | api, api-worker, api-migrate | **OPEN**: depends on D3 (Atlas vs DocumentDB) |
| `JWT_SECRET` | file `secrets/jwt_secret` | `/shiphub/prod/api/jwt-secret` | SecureString | api, api-worker, api-migrate | new random value (≥ 24 chars), never the laptop one |
| `AUTH_PRIVATE_KEY` | file `secrets/auth_private_key_b64` | `/shiphub/prod/api/auth-private-key` | SecureString | api, api-worker, api-migrate | new RSA key, base64 (≈ 2.3 KB, fits a standard parameter) |
| `INTERNAL_API_KEY` | `env/*.env` (`replace_with_a_long_random_value`) | `/shiphub/prod/shared/internal-api-key` | SecureString | api, api-worker, api-migrate, tracking-* | new random value |
| `MOCK_EXPRESS_API_KEY` | file `secrets/mock_express_api_key` | `/shiphub/prod/carrier/mock-express-api-key` | SecureString | api*, carrier* | new random value |
| `SWIFT_POST_API_KEY` | file `secrets/swift_post_api_key` | `/shiphub/prod/carrier/swift-post-api-key` | SecureString | api*, carrier* | new random value |
| `MOCK_EXPRESS_WEBHOOK_SECRET` | file `secrets/mock_express_webhook_secret` | `/shiphub/prod/carrier/mock-express-webhook-secret` | SecureString | api*, carrier* | new random value; one secret per carrier |
| `SWIFT_POST_WEBHOOK_SECRET` | file `secrets/swift_post_webhook_secret` | `/shiphub/prod/carrier/swift-post-webhook-secret` | SecureString | api*, carrier* | new random value, different from Mock Express's |
| `ADMIN_PASSWORD` | not set (seeder default, laptop only) | `/shiphub/prod/demo/admin-password` | SecureString | api-demo-seed (Day 41 journey only) | new random value; the seeder refuses the Git default in production |
| `SEED_SELLER_PASSWORD` | not set (`password1234`, laptop only) | `/shiphub/prod/demo/seller-password` | SecureString | api-demo-seed (Day 41 journey only) | new random value; the seeder refuses the Git default in production |
| `WEB_ORIGIN` | `http://localhost:5173` | `/shiphub/prod/api/web-origin` | String | api* | `infra/shiphub.yml` parameter `WebOrigin` (`https://` only; placeholder until D6) |
| `SHIPMENT_WEBHOOK_QUEUE_URL` | real SQS queue URL in `env/development.env` | `/shiphub/prod/sqs/webhook-queue-url` | String | api* | `infra/shiphub.yml` writes the URL of the existing queue `shiphub-queue` |
| `SHIPMENT_TRACKING_QUEUE_URL` | real SQS queue URL in `env/development.env` | `/shiphub/prod/sqs/tracking-queue-url` | String | api*, tracking-* | `infra/shiphub.yml` writes the URL of the existing queue `tracking-result-queue` |
| `S3_SHIPMENT_LABELS_BUCKET` | bucket name in `env/development.env` | `/shiphub/prod/s3/labels-bucket` | String | api* | `infra/shiphub.yml` parameter `LabelsBucketName` (the existing bucket) |

`api*` = api, api-worker and api-migrate (they load the same `config.js`).

## Plain settings (in the task definition `environment`)

| Variable | Laptop (compose) | AWS (task definition) | Why it differs |
|---|---|---|---|
| `NODE_ENV` | `development` / `test` | `production` | Turns on the fail-fast checks below |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Docker secret files | **not set**: the config refuses them in production | The SDK uses the ECS task role instead |
| `PG_ROOT_USER` | `shiphub` | `shiphub` | Same; per-service users are decision D8 |
| `MONGO_HOST` / `MONGO_PORT` / `MONGO_ROOT_USER` | `mongo` / `27017` / `admin` | not used | Replaced by `MONGODB_URI` |
| `TRACKING_SERVICE_URL` | `http://tracking-api:3001` | `http://tracking-api.shiphub.local:3001` | Cloud Map private DNS instead of the compose network |
| `MOCK_EXPRESS_URL` / `SWIFT_POST_URL` | `http://shiphub-carrier:4000/...` | `http://carrier.shiphub.local:4000/...` | Cloud Map |
| `SHIPHUB_WEBHOOK_URL` (carrier) | `http://api:3000/webhooks/carriers` | `http://api.shiphub.local:3000/webhooks/carriers` | Cloud Map |
| `API_URL` (carrier) | `http://localhost:3000` (default) | `http://carrier.shiphub.local:4000` | The carrier refuses localhost in production |
| `PORT` (tracking) | `3001` (compose) | `3001` | Same; the code default was 3000 and is now 3001 |
| `REDIS_URL` | `redis://redis:6379` | **not set** (API reads the database) | **OPEN**: decision D4 |
| `OPENSEARCH_URL` | `http://opensearch:9200` | **not set** at first: search uses the database fallback from ADR 0002 | **OPEN**: decision D9 (managed OpenSearch cost) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://jaeger:4318` | not set; `OTEL_SDK_DISABLED=true` | **OPEN**: decision D5 |
| `METRICS_PORT` (workers) | `9464`, scraped by Prometheus | `9464`, used only by the container health check | **OPEN**: decision D5 |
| `PGSSLMODE` | not set (= `disable`, the compose postgres has no TLS) | `verify-full` | RDS: encrypted, certificate checked; production refuses anything else |
| `PGSSLROOTCERT` | not set | `/app/certs/rds-global-bundle.pem` | AWS RDS CA bundle, baked into every image |
| `LOG_LEVEL` | `info` (`debug` sometimes) | `info` | |
| `AWS_REGION` | `ap-southeast-2` | `ap-southeast-2` | Same (decision D1) |

Unchanged everywhere: `PGPORT=5432`, `PGDATABASE=shiphub`, `TRACKING_DATABASE=shiphub_tracking`,
`CARRIER_PGDATABASE=mock_carrier`, carrier timeouts and breaker, cache TTLs, `WEBHOOK_ENABLED=true`.

## Not settings but also different

| Thing | Laptop | AWS |
|---|---|---|
| Image | built from source, `dev` target, code mounted as a volume | `prod` / `runtime` target, tagged with the git commit SHA |
| Migrations | `migrate` compose service runs `db:migrate-pg && db:seed && db:rebuild-view` | one-off ECS task runs `db:migrate-pg && db:rebuild-view` (**no demo seed**, decision D7) |
| Logs | `docker compose logs` | CloudWatch Logs `/shiphub/<service>` |
| Web app | Vite dev server on `:5173` | **OPEN**: static build on S3 + CloudFront (decision D6) |

## Creating the parameters (Day 41, from a shell that has an AWS role, never from CI)

```sh
# SecureString: value typed in or generated, never written to a file in the repo
aws ssm put-parameter --name /shiphub/prod/api/jwt-secret --type SecureString \
  --value "$(openssl rand -base64 36)"
# String: copy from the resource once it exists
aws ssm put-parameter --name /shiphub/prod/postgres/host --type String \
  --value "<RDS endpoint>"
```
