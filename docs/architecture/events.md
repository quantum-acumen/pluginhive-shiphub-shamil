# Carrier events: flow, failures, DLQ and IAM

## Event walkthrough

1. The carrier (`shiphub-carrier`) sends a signed webhook to `POST /webhooks/carriers` (carrier name
   in the body).
2. `verify-carrier-signature` checks the HMAC and timestamp. Bad signature → `401`.
3. `webhook-adapter.js` normalizes the payload (Mock Express or Swift Post) to one shape:
   `{ eventId, reference, trackingNumber, status, occurredAt, ... }`. Bad payload → `400`.
4. The API sends the event to two SQS queues and answers `202`:
   - `SHIPMENT_WEBHOOK_QUEUE_URL`, read by the API worker (`shiphub-api/worker.js`);
   - `SHIPMENT_TRACKING_QUEUE_URL`, read by `shiphub-tracking`.
5. **API worker** (`workers/tracking-result.worker.js`): finds the shipment by carrier reference and
   applies the event in one PostgreSQL transaction (`FOR UPDATE`). It skips a repeated `eventId`
   and never moves the status backwards. It then syncs the MongoDB order item. Only when the
   status actually changed does it notify the API, which pushes `seller:item:updated` (room
   `seller:<sellerId>`) and `order:item:updated` (room `order:<orderId>:seller:<sellerId>`) over
   Socket.IO.
6. **Tracking service** (`consumers/tracking-event.consumer.js`): validates the event and stores it in
   `tracking_events`, using `eventId` as the primary key.
7. Each worker deletes the message only after it succeeds (see below for failures).

Socket rooms: a seller can only join their own `seller:` room. `order:subscribe` checks that the
seller has an item in the order, and the room is per seller, so a seller never gets another
seller's updates.

## Failure modes

| Failure | What happens | Result |
| :--- | :--- | :--- |
| Bad signature / bad payload at the webhook | `401` / `400`; nothing is queued | The carrier sees the error |
| SQS send fails at the webhook | `5xx` to the carrier | The carrier retries with backoff (up to 6 attempts) |
| Same webhook delivered twice | Second `eventId` is a no-op in both services | No duplicate row, no socket update |
| Out-of-order event (older `occurredAt`) | Stored in history, status not changed | No socket update |
| Invalid message in the queue (bad JSON, wrong contract) | `PermanentError` → message deleted and logged | Not retried |
| Unknown shipment reference, carrier or tracking number mismatch | `PermanentError` → deleted and logged | Not retried |
| DB / Mongo / network error | Visibility timeout set to 10, 20, 40, 80, then 120 s | Retried; after `maxReceiveCount` it moves to the DLQ |
| Socket notify fails | Logged only; DB is already committed | The page shows the change on its next refresh |
| Tracking service down | Messages wait in its own queue | Processed when it comes back; the API is unaffected |
| Carrier API down | Circuit breaker opens after `CARRIER_BREAKER_THRESHOLD` failures | Fast `503` until `CARRIER_BREAKER_COOLDOWN_MS` passes |

To test carrier outages, set `CARRIER_FAIL_RATE` (0 to 1) on `shiphub-carrier`. That share of carrier
API calls gets a `503` with `Retry-After: 1`. `/health` is never failed.

## Dead-letter queue

Each of the two queues needs its own DLQ, set up in AWS (it is not created by code):

```json
{ "deadLetterTargetArn": "arn:aws:sqs:<region>:<account>:<queue>-dlq", "maxReceiveCount": "5" }
```

- Only temporary failures reach the DLQ. Permanent ones are deleted at once, so the DLQ holds
  messages worth replaying.
- To replay after a fix, use SQS "Start DLQ redrive" in the console. Replays are safe because both
  consumers are idempotent on `eventId`.
- Set the DLQ retention to 14 days and alarm on `ApproximateNumberOfMessagesVisible > 0`.

## IAM

Least privilege, one policy per service:

| Principal | Actions | Resource |
| :--- | :--- | :--- |
| shiphub-api (web) | `sqs:SendMessage` | both queues |
| shiphub-api (worker) | `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility`, `sqs:GetQueueAttributes` | webhook queue |
| shiphub-tracking | `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility`, `sqs:GetQueueAttributes` | tracking queue |
| Operators | `sqs:StartMessageMoveTask`, `sqs:ReceiveMessage` | DLQs |

The keys go in the env file or the Docker secrets, never in `*.env.example`. If a key leaks,
deactivate it in IAM first, then create a new one.

## Why SQS and not SNS

- **We need a buffer, not only delivery.** SNS pushes a message once and keeps nothing. If a
  consumer is down, the message is gone unless it lands in a queue. SQS keeps it until a worker
  deletes it.
- **Retries and a DLQ per consumer.** With SQS, each consumer controls its own retry timing
  (visibility timeout) and has its own DLQ. A failure in the tracking service never slows down
  the API worker.
- **Pull at our own pace.** Workers long-poll with a fixed concurrency, so a burst of webhooks
  can't overload PostgreSQL.
- **Trade-off:** the API currently sends each event to both queues itself. If more consumers are
  added, the next step is SNS → SQS fan-out: one SNS topic with one SQS queue per consumer. That
  keeps everything above and removes the double send.
