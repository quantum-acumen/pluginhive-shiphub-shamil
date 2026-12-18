# Open decisions

These are not decided yet. Each has a recommendation, an owner and a date.
Anything marked **OPEN** in `settings.md`, `telemetry.md` or the ADR points to
a row here. When a decision is made, change its status, record the outcome and
update the file it affects.

Rows marked **blocks Day 41** must be decided before anything is created in AWS.

| ID | Decision | Options | Recommendation | Owner | Due | Status |
|---|---|---|---|---|---|---|
| D1 | AWS account and region | existing class account / a new account; `ap-southeast-2` / another region | Use the account that already holds the SQS queues and S3 bucket, in `ap-southeast-2`, so no data moves between regions | Shamil | 2026-12-18 | Open, **blocks Day 41** |
| D2 | Network for tasks | public subnets + public IP (no NAT) / private subnets + NAT gateway (+$43/month) / private subnets + VPC endpoints (~$7 per endpoint per month) | Public subnets for the class; security group allows inbound only from the ALB and between ShipHub tasks. Move to private subnets + endpoints before real customer data | Shamil | 2026-12-18 | Open, **blocks Day 41** |
| D3 | MongoDB in AWS | MongoDB Atlas M0 (free, Sydney) / Amazon DocumentDB (≈ $60+/month, not fully Mongo-compatible) / Mongo on a Fargate task with EFS | Atlas M0. Tasks have changing public IPs, so the Atlas allow-list must be `0.0.0.0/0` with TLS and a strong password; PrivateLink needs a paid tier | Shamil | 2026-12-18 | Open, **blocks Day 41** |
| D4 | Redis cache | none (the API reads the database when Redis is unset) / ElastiCache `cache.t4g.micro` (≈ $13/month) / ElastiCache Serverless | None at first. Add ElastiCache when `TargetResponseTime` p95 on tracking reads exceeds the SLO | Shamil | 2026-12-22 | Open |
| D5 | Application metrics and traces | ADOT sidecar → CloudWatch EMF + X-Ray / ADOT → Managed Prometheus + X-Ray / Grafana Cloud / nothing | ADOT sidecar: SLI metrics to CloudWatch (EMF), traces to X-Ray at 10% sampling (`telemetry.md` §3–4) | Shamil | 2026-12-23 | Open |
| D6 | Web app hosting and HTTPS | S3 + CloudFront (`/api/*`, `/socket.io/*` → ALB) / Amplify Hosting / nginx on Fargate | S3 + CloudFront with an ACM certificate; its `https://` URL becomes `/shiphub/prod/api/web-origin`. A custom domain is optional | Shamil | 2026-12-19 | Open, **blocks a working UI**, not the API |
| D7 | Data in production | run `db:seed` (demo sellers, orders, admin) / no seed, create the first admin with a one-off task | No demo seed (the migration task definition already leaves it out). Write a one-off `create-admin` script with its password read from SSM | Shamil | 2026-12-19 | Open |
| D8 | Database users | one RDS master user for all three databases / one user per service with rights on its own database | Per-service users (`shiphub_api`, `shiphub_tracking`, `shiphub_carrier`) with the master user only for migrations. Until then all share `/shiphub/prod/postgres/root-password` | Shamil | 2026-12-23 | Open |
| D9 | OpenSearch in AWS (ADR 0002) | Amazon OpenSearch Service `t3.small.search` (≈ $30+/month) / OpenSearch Serverless (minimum is high) / database fallback only | Database fallback at first (`OPENSEARCH_URL` unset). Add the managed domain when free-text name search is needed in the demo | Shamil, with the reviewer of ADR 0002 | 2026-12-23 | Open |
| D10 | Mock carrier in AWS | deploy `carrier` + `carrier-worker` as planned / replace with a real carrier sandbox | Deploy the mock carrier: the end-to-end booking and webhook flow needs it | Shamil | 2026-12-18 | Open |
| D11 | Alarms and who is paged | CloudWatch alarms → SNS e-mail / no alarms | The 7 alarms in `telemetry.md` §5, e-mail to the owner | Shamil | 2026-12-22 | Open |
| D12 | More than one API task | stay at `desiredCount: 1` / 2 tasks with ALB stickiness + a Socket.IO Redis adapter | Stay at 1 until D4 adds Redis: Socket.IO rooms are in memory, so a second task would miss events | Shamil | 2026-12-23 | Open |
| D13 | How AWS resources are created on Day 41 | console / AWS CLI script / Terraform or CDK | AWS CLI commands written down in `deploy/README.md` for Day 41; move to Terraform once the plan is stable | Shamil | 2026-12-18 | Open, **blocks Day 41** |
| D14 | Execution role scope | one execution role reading `/shiphub/prod/*` / one per service reading only its own parameters | One shared role for the class (simpler). Split it before real data so a carrier task cannot read the JWT key | Shamil | 2026-12-23 | Open |
