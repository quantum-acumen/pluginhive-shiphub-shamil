# Carrier events: flow, failures, DLQ and IAM

## Event walkthrough

1. The carrier (`shiphub-carrier`) sends a signed webhook to `POST /webhooks/carriers`. The
   carrier name is in the body (`carrier`).
2. `middleware/verify-carrier-signature.js` checks the HMAC (`x-carrier-signature`) and the
   timestamp (`x-carrier-timestamp`). Bad signature → `401`.
3. `integrations/carriers/adapters/webhook-adapter.js` turns the Mock Express or Swift Post payload
   into one shape: `{ eventId, reference, status, occurredAt, raw }`. Bad payload → `400`.
4. `services/carrier-webhook.service.js` accepts only the statuses in the processor's `STATUS_MAP`.
   It sends the event to the SQS queue (`SHIPMENT_WEBHOOK_QUEUE_URL`) and answers `202`.
5. The API worker (`workers/shipment-webhook.worker.js`, started by `worker.js`) reads the queue and
   calls `services/shipment-webhook-processor.service.js`. The processor:
   - finds the shipment by carrier code and `reference`;
   - applies the event in one PostgreSQL transaction (`SELECT … FOR UPDATE`). A repeated `eventId`
     is a no-op, and an older or not-allowed status is stored in the history without changing the
     status;
   - syncs the MongoDB order item;
   - only when the status actually changed, asks the API to push `seller:item:updated` (room
     `seller:<sellerId>`) and `order:item:updated` (room `order:<orderId>:seller:<sellerId>`) over
     Socket.IO.
6. The worker deletes the message only after it succeeds. See below for failures.

Socket rooms: a seller can only join their own `seller:` room. `order:subscribe` checks that the
seller has an item in the order, and the room is per seller, so a seller never gets another
seller's updates.

## Failure modes

| Failure | What happens | Result |
| :--- | :--- | :--- |
| Bad signature / bad payload / unknown status at the webhook | `401` / `400`; nothing is queued | The carrier sees the error |
| SQS send fails at the webhook | `5xx` to the carrier | The carrier retries with backoff (up to 6 attempts) |
| Same webhook delivered twice | The second `eventId` is a no-op | No duplicate history entry, no socket update |
| Out-of-order event (older `occurredAt`) | Stored in history, status not changed | No socket update |
| Invalid message in the queue (bad JSON, wrong version/type, missing fields) | `PermanentError` → message deleted and logged | Not retried |
| Unknown shipment reference, carrier or tracking number mismatch | `PermanentError` → message deleted and logged | Not retried |
| PostgreSQL / MongoDB / network error | Visibility timeout set to 10, 20, 40, 80, then 120 s | Retried; after `maxReceiveCount` it moves to the DLQ |
| Socket notify fails | Logged only; the database is already committed | The page shows the change on its next refresh |
| API worker down | Messages wait in the queue | Processed when the worker comes back |
| Carrier API down | Circuit breaker opens after `CARRIER_BREAKER_THRESHOLD` failures | Fast `503` until `CARRIER_BREAKER_COOLDOWN_MS` passes |

To test carrier outages, set `CARRIER_FAIL_RATE` (0 to 1) on `shiphub-carrier`. That share of
carrier API calls gets a `503` with `Retry-After: 1`. `/health` is never failed.

## Dead-letter queue

The DLQ is set up in AWS; the code does not create it. On the webhook queue, set this redrive
policy:

```json
{ "deadLetterTargetArn": "arn:aws:sqs:<region>:<account>:<queue>-dlq", "maxReceiveCount": "5" }
```

- Only temporary failures reach the DLQ. Permanent ones are deleted at once, so the DLQ holds only
  messages worth replaying.
- To replay after a fix, use "Start DLQ redrive" in the SQS console. Replays are safe because the
  worker is idempotent on `eventId`.
- Set the DLQ retention to 14 days and add a CloudWatch alarm on
  `ApproximateNumberOfMessagesVisible > 0`.

## IAM

Least privilege, one policy per role:

| Principal | Actions | Resource |
| :--- | :--- | :--- |
| shiphub-api (web) | `sqs:SendMessage` | webhook queue |
| shiphub-api (worker) | `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility`, `sqs:GetQueueAttributes` | webhook queue |
| Operators | `sqs:StartMessageMoveTask`, `sqs:ReceiveMessage` | DLQ |

The keys go in `env/<env>.env` or Docker secrets, never in `*.env.example`. If a key leaks,
deactivate it in IAM first, then create a new one. Removing it from the code does not remove it
from git history.

## Why SQS and not SNS

- **We need a buffer, not only delivery.** SNS pushes a message once and keeps nothing. If the
  worker is down, the message is lost unless it lands in a queue. SQS keeps it until a worker
  deletes it.
- **Retries and a DLQ.** With SQS the worker controls its own retry timing (visibility timeout),
  and failed messages end up in a DLQ we can replay.
- **Pull at our own pace.** Workers long-poll with a fixed concurrency, so a burst of webhooks
  can't overload PostgreSQL.
- **Trade-off:** there is one consumer today. If more services need the same events, the next step
  is SNS → SQS fan-out: one SNS topic with one SQS queue per consumer. That keeps everything above.
