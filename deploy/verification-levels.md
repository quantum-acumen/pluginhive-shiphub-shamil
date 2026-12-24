# Levels of verification for ShipHub in AWS

Each level answers a different question, and passing one level says nothing
about the next. `deploy/scripts/verify.sh all` checks levels 1 to 4 in order and
stops at the first failure. Level 5 is the full end-to-end done by a person.

| # | Level | Question it answers | Evidence that proves it | What it cannot prove |
|---|---|---|---|---|
| 1 | **Deploy status** | Is the revision we built actually running? | Every ECS service: running = desired, PRIMARY deployment on this commit's task definition, `rolloutState = COMPLETED`; ALB target `healthy` | That the code works. A task can run, pass `/health/live` and still fail every request (wrong config value, missing permission used only on a code path) |
| 2 | **Health** | Can each service reach what it depends on? | `/health/ready` through the ALB (api: postgres, mongo, sqs `up`); tracking-api and carrier answering inside the VPC (probe task); each service's `Connected to PostgreSQL ... tls: TLSv1.3` log line; `/internal*` and `/metrics*` return 404 from outside, task IPs do not answer | That a business flow works. Readiness checks connectivity, not permissions on every action (for example `sqs:SendMessage` or `s3:PutObject`), nor the carrier's webhook secret, nor anything asynchronous |
| 3 | **Critical journey** | Does the one flow that matters work, end to end, in this environment? | `journey.mjs`: admin creates an order → seller buys a MOCK_EXPRESS label (api → carrier, label in S3, event on SQS) → tracking history from the Tracking Service → the carrier moves the shipment to `DELIVERED` → its webhook is processed by the api-worker → the seller's browser session receives the live Socket.IO update | Other flows (Swift Post, returns, cancellations, search), load, concurrency, and that the result was recorded by our telemetry. It also cannot prove that live updates reach a seller connected to a *second* api task: there is one api task today and Socket.IO has no shared adapter, so the journey's socket and the internal notify call always reach the same task |
| 4 | **Telemetry** | Can we see, after the fact, what that journey did? | For the journey's correlation ID: log lines in all 6 service log groups (Logs Insights); spans from all 6 services in X-Ray (`shiphub_correlation_id` annotation); this run's data points in CloudWatch for the business metrics (orders, labels, webhook outcomes) | That the telemetry is complete for other requests (sampling, dropped log lines in `non-blocking` mode), or that a dashboard or alarm would page anyone in time |
| 5 | **Full end-to-end** | Does a real user, in a browser, get what they expect? | A person uses the web app against this environment: logs in as a seller, buys a label, sees the status change live, downloads the label | Anything automated: it is not repeatable on every deploy. On Day 42 the web app is not hosted in AWS (decision D6), so level 5 stays manual and partial (API + Socket.IO only) |

## Rules the script follows

- **In order, first failure stops it.** A failed level makes later levels meaningless
  (no journey without healthy services; no telemetry without a journey).
- **Empty is a failure.** "No services", "no targets", "0 log lines" or
  "0 spans" fail the check; they are never printed as `ok`.
- **The journey's correlation ID is the key** that joins levels 3 and 4. Every
  telemetry check searches for *this run's* ID and *this run's* time window, so
  old data cannot make a check pass.
- **Honesty switch.** Each level 4 check must fail when its telemetry is
  missing. If it passes anyway, it is not looking at the data it claims to:
  - logs: `verify.sh telemetry --check logs --correlation-id day42-never-ran`
  - traces: `verify.sh telemetry --check traces --correlation-id day42-never-ran`
  - metrics carry no IDs (cardinality), so their run is a time window:
    `verify.sh telemetry --check metrics --since <now, after the journey>`
    finds no order, label or delivery in that window.

  The pure checks are also unit-tested offline: empty input fails
  (`deploy/scripts/telemetry-check.test.mjs`, run by `npm run deploy:check:test` in CI).
- **A check's verdict never lives in a shell variable set inside a pipeline.**
  On Day 41 `services` and `internal` set `failed=1` inside `{ ... } | evidence`,
  which runs in a subshell, so they could never fail. Each problem is now a
  `FAIL` line in the evidence file, and the check fails on the first one.
- **Exit code** is non-zero on any failure, so the script can gate a pipeline.
