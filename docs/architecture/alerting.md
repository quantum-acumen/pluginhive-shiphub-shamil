# Alarms and SLOs

Two layers:

- **CloudWatch alarms** on the SQS queues (AWS side): is work piling up or
  being dead-lettered? Defined in [`infra/cloudwatch/alarms.yml`](../../infra/cloudwatch/alarms.yml).
- **SLOs** measured in Prometheus from the services' own metrics: are users
  getting good answers, and how much error budget is left?
  Rules in [`monitoring/prometheus/rules/slo.yml`](../../monitoring/prometheus/rules/slo.yml).

## CloudWatch alarms

All alarms notify the `shiphub-alarms` SNS topic on **both** ALARM and OK, and
treat missing data as not breaching (SQS stops sending metrics for idle queues).

| Alarm | Metric (AWS/SQS) | Queue | Threshold | Window | Why this threshold |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `shiphub-tracking-queue-depth-high` | `ApproximateNumberOfMessagesVisible`, Maximum | `tracking-result-queue` | > 50 | 5 of 5 one-minute periods | Normal depth is ~0: three workers clear a carrier burst in seconds. 50 for 5 minutes means `tracking-worker` is stopped or far behind. |
| `shiphub-tracking-queue-oldest-message-old` | `ApproximateAgeOfOldestMessage`, Maximum | `tracking-result-queue` | > 300 s | 5 of 5 one-minute periods | Catches a slow trickle that never reaches 50 but leaves history minutes stale. |
| `shiphub-tracking-dlq-not-empty` | `ApproximateNumberOfMessagesVisible`, Maximum | `tracking-result-dlqueue` | > 0 | 1 one-minute period | Permanent failures are deleted, so anything here was retried `maxReceiveCount` (10) times and needs a person. |
| `shiphub-webhook-dlq-not-empty` | `ApproximateNumberOfMessagesVisible`, Maximum | `shiphub-dlqueue` | > 0 | 1 one-minute period | Same, for the API worker's queue (`maxReceiveCount` 3). |

Deploy (needs `cloudformation:*`, `cloudwatch:PutMetricAlarm`, `sns:CreateTopic`):

```bash
aws cloudformation deploy --stack-name shiphub-alarms \
  --template-file infra/cloudwatch/alarms.yml \
  --parameter-overrides AlarmEmail=<you@example.com>
```

The DLQ names default to the deployed queues (`tracking-result-dlqueue`,
`shiphub-dlqueue`). If yours differ, pass `TrackingDlqName=` and
`WebhookDlqName=`: an alarm on a queue that does not exist gets no data and
stays OK forever. Check with
`aws sqs get-queue-attributes --attribute-names RedrivePolicy --queue-url <source queue>`.

### Runbook

| Alarm | First checks | Fix |
| :--- | :--- | :--- |
| Queue depth / oldest message | `docker compose ps tracking-worker`; its logs for `queue.receive.failed`; `/health` of `tracking-api` (Postgres down?) | Start or fix the worker; it drains the backlog on its own (events are idempotent). |
| DLQ not empty | Read one message in the SQS console; search its `correlationId` in both services' logs | Fix the cause, then "Start DLQ redrive" (safe: consumers are idempotent on `eventId`). |

### Drill: ALARM → OK

`scripts/alarm-drill.sh` triggers the alarms with real messages. Drill
messages are not a valid tracking contract, so if a worker reads one it is a
`PermanentError` and deleted: nothing is stored.

```bash
# Queue depth
docker compose stop tracking-worker
scripts/alarm-drill.sh depth 60          # 60 messages on the tracking queue
# ~5-6 min later: shiphub-tracking-queue-depth-high = ALARM
docker compose start tracking-worker     # drains them
# ~5 min later: OK
scripts/alarm-drill.sh history shiphub-tracking-queue-depth-high

# DLQ
scripts/alarm-drill.sh dlq               # one drill message in the tracking DLQ (read from its RedrivePolicy)
# ~1-2 min later: shiphub-tracking-dlq-not-empty = ALARM
scripts/alarm-drill.sh clear-dlq         # deletes drill messages only, never purges
# ~1-2 min later: OK
scripts/alarm-drill.sh history shiphub-tracking-dlq-not-empty
```

Paste both `history` tables in the PR description as the ALARM → OK evidence.

## SLOs

Window: **rolling 28 days** for both (four whole weeks, so weekday/weekend
traffic is always weighted the same). Prometheus keeps 30 days
(`--storage.tsdb.retention.time=30d`) so the whole window is available.

### SLO 1: API availability: 99.5%

| | |
| :--- | :--- |
| **SLI** | Share of `shiphub-api` HTTP responses that are not `5xx`. |
| **Counted** | Every request with a matched route. Excluded: `/health*` probes, `/metrics` scrapes (not counted at all) and `unmatched` paths (scanners, 404s for routes that do not exist). |
| **Target** | 99.5% over 28 days. |
| **Error budget** | 0.5% of requests, about 3 h 22 min of full outage per 28 days. |
| **Measured** | `shiphub_http_requests_total` → recording rule `sli:api_requests:ratio_good_28d`. |
| **Limitation** | GraphQL returns `200` for resolver errors, so this SLI only sees failures that reach HTTP as `5xx`. `shiphub_graphql_operations_total{outcome="error"}` is watched on the dashboard but not in the SLO, because it also counts users' own mistakes (validation, not found). |

### SLO 2: tracking events stored: 99%

| | |
| :--- | :--- |
| **SLI** | Share of `tracking-worker` processing attempts that stored the event (`success`) or found it already stored (`duplicate`). |
| **Target** | 99% over 28 days. |
| **Error budget** | 1% of attempts. A retried failure costs budget even if the retry later succeeds, so long retry storms show up. |
| **Measured** | `shiphub_webhook_processing_duration_seconds_count{service="shiphub-tracking-worker"}` by `outcome` → `sli:tracking_events:ratio_good_28d`. |
| **Freshness** | Not part of the SLI (the queue wait is not measured in-process). It is guarded by the `oldest-message-old` alarm above (300 s). |

```promql
sli:api_requests:ratio_good_28d          # e.g. 0.9993 -> meeting 99.5%
sli:tracking_events:ratio_good_28d
# Error budget left (1 = untouched, 0 = spent)
1 - (1 - sli:api_requests:ratio_good_28d) / (1 - 0.995)
```

### Burn-rate alerts

`ApiAvailabilityFastBurn` and `TrackingEventsFastBurn` fire when the 5-minute
error rate is more than **14.4×** the budget rate for 5 minutes. At that pace
a 28-day budget is gone in about 2 days. They are Prometheus alerts (visible
at http://localhost:9090/alerts); there is no Alertmanager in the local stack.

### What happens when the budget is spent
Feature work on the affected path stops until the SLI is back above target;
the next changes are reliability fixes for whatever spent the budget.
