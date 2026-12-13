# Health checks: liveness and readiness

Both HTTP services expose the same three endpoints (`lib/health.js`, one copy
per service, kept in step):

| Endpoint | Question it answers | Touches dependencies | Status |
| :--- | :--- | :--- | :--- |
| `GET /health/live` | Is the process up and its event loop answering? | No | Always `200` while the process runs |
| `GET /health/ready` | Can it serve real traffic right now? | Yes | `200` when every **required** dependency is up, else `503` |
| `GET /health` | Same as `/health/ready` | Yes | Same |

Liveness never checks a dependency on purpose: a database outage must not get
healthy containers restarted in a loop. Readiness is what a load balancer
uses to stop sending traffic.

## What each service checks

| Service | Dependency | Required | Check | Timeout | Cached |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `shiphub-api` | Postgres (`shiphub`) | yes | `SELECT 1` | 1.5 s | no |
| `shiphub-api` | MongoDB | yes | connected, then `ping` | 1.5 s | no |
| `shiphub-api` | SQS, both queues | yes | `GetQueueAttributes(QueueArn)` on `SHIPMENT_WEBHOOK_QUEUE_URL` and `SHIPMENT_TRACKING_QUEUE_URL` (webhooks are published to both) | 2 s | 15 s |
| `shiphub-api` | Redis | **no** | `PING` | 1.5 s | no |
| `shiphub-tracking` | Postgres (`shiphub_tracking`) | yes | `SELECT 1` | 1.5 s | no |
| `shiphub-tracking` | SQS, tracking queue | yes | `GetQueueAttributes(QueueArn)` on `SHIPMENT_TRACKING_QUEUE_URL` | 2 s | 15 s |

- Redis is optional because both caches fall back to the database
  ([caching.md](caching.md)). Redis down gives `200` with `"status": "degraded"`.
- The SQS check needs `sqs:GetQueueAttributes` on those queues, granted to
  `shiphub-api (web)` and `shiphub-tracking (api)` in the IAM table in
  [events.md](events.md). Without it the check fails with `AccessDenied` and
  readiness returns `503` even when the queues are fine.
- The SQS result is cached for 15 seconds so probes every few seconds do not
  each become a billed AWS call.
- Checks run in parallel; a hanging dependency counts as down after its
  timeout, so the probe itself never hangs.

## Response

```json
// 503 Service Unavailable
{
  "status": "unavailable",
  "service": "shiphub-api",
  "checks": {
    "postgres": { "status": "up",   "latencyMs": 2,    "required": true },
    "mongo":    { "status": "down", "latencyMs": 1500, "required": true, "error": "timed out after 1500ms" },
    "sqs":      { "status": "up",   "latencyMs": 41,   "required": true },
    "redis":    { "status": "up",   "latencyMs": 1,    "required": false }
  },
  "uptimeSeconds": 5321
}
```

`status` is `ok` (all up), `degraded` (only an optional dependency down) or
`unavailable` (a required one down, `503`). Error messages are the driver's
message only, no connection strings or credentials.

## Where each endpoint is used

| Caller | Endpoint | Why |
| :--- | :--- | :--- |
| Docker Compose `healthcheck` (`api`, `tracking-api`) | `/health/live` | Restart and `depends_on` decisions. Using readiness here would keep the whole stack from starting whenever SQS is unreachable, as in CI, which has no real AWS. |
| Load balancer / ECS target group (AWS) | `/health/ready` | Stop routing to an instance that cannot reach its dependencies. |
| People and e2e smoke tests | `/health` | Full picture in one call. `cross-service.e2e.test.js` expects `200` (real AWS); `carrier-shipping.e2e.test.mjs` only checks `/health/live`. |

Health probes are not logged unless they fail (then at `warn`), are not
traced, and are excluded from the availability SLI ([alerting.md](alerting.md)).

## Try it

```bash
curl -s localhost:3000/health | jq                       # api (published)
docker compose exec tracking-api wget -qO- http://127.0.0.1:3001/health   # tracking (internal only)
docker compose stop mongo && curl -si localhost:3000/health | head -1     # HTTP/1.1 503
docker compose start mongo
```

Tests: `shiphub-api/tests/health.test.js` and
`shiphub-tracking/tests/unit/health.test.js` (required down → 503, optional
down → degraded, timeout, SQS result cached, liveness never calls a dependency).
