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
| Tracking service down | Messages wait in its own queue | Processed when it comes back; `shipmentTracking` serves the order copy (`historySource: ORDER_FALLBACK`) after at most `TRACKING_SERVICE_TIMEOUT_MS` |
| Carrier API down | Circuit breaker opens after `CARRIER_BREAKER_THRESHOLD` failures | Fast `503` until `CARRIER_BREAKER_COOLDOWN_MS` passes |

To test carrier outages, set `CARRIER_FAIL_RATE` (0 to 1) on `shiphub-carrier`. That share of carrier
API calls gets a `503` with `Retry-After: 1`. `/health` is never failed.

## Dead-letter queue (one per queue)

DLQs are set up in AWS; the code does not create them. Each source queue has its own DLQ,
so a failure in one consumer never mixes with the other's:

| Source queue (env var) | Consumer | DLQ | `maxReceiveCount` | Visibility timeout | Retention (source / DLQ) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `shiphub-queue` (`SHIPMENT_WEBHOOK_QUEUE_URL`) | `shiphub-worker` (API worker) | `shiphub-dlqueue` | 3 | 30 s default; the worker sets 10–120 s per retry | 4 days / 4 days |
| `tracking-result-queue` (`SHIPMENT_TRACKING_QUEUE_URL`) | `tracking-worker` | `tracking-result-dlqueue` | 10 | 30 s default; the worker sets 10–120 s per retry | 4 days / 4 days |

Redrive policy on each source queue:

```json
{ "deadLetterTargetArn": "arn:aws:sqs:<region>:<account>:tracking-result-dlqueue", "maxReceiveCount": 10 }
```

- Only temporary failures reach a DLQ. Permanent ones (bad JSON, wrong contract, unknown shipment)
  are deleted at once and logged as `queue.message.dropped`, so a DLQ only holds messages worth replaying.
- Alarm on `ApproximateNumberOfMessagesVisible > 0` for each DLQ.
- To replay after a fix, use "Start DLQ redrive" in the SQS console. Replays are safe because both
  consumers are idempotent on `eventId`.
- Both queues and both DLQs use SQS-managed encryption (SSE-SQS).

## S3: shipment labels bucket

`S3_SHIPMENT_LABELS_BUCKET` holds carrier labels (`labels/<shipmentId>.svg`) and booking manifests
(`manifests/<shipmentId>.json`). Only `shiphub-api` uses it (`utils/shipment-label.util.js`).

| Setting | Value | Why |
| :--- | :--- | :--- |
| Block Public Access | All four settings on, at bucket and account level | Labels contain names and addresses; nothing in the bucket is public |
| Object Ownership | Bucket owner enforced (ACLs disabled) | No object can be made public with an ACL |
| Bucket policy | Deny any request where `aws:SecureTransport` is `false` | HTTPS only |
| Encryption | SSE-S3 (AES-256) by default | Encrypted at rest |
| Versioning | Off | A label can be regenerated from the carrier; no history needed |
| Access for sellers | Presigned `GetObject` URL, valid 15 min (`expiresIn = 900`), created only after the seller-ownership check | The browser never gets AWS credentials or a permanent link |

`shiphub-tracking` has no S3 access.

**Labels uploaded before the `labels/` prefix** were stored at the bucket root
(`<shipmentId>.svg`). Each shipment keeps the key it was uploaded with, so its
signed link still points at the root object, which the policy below does not
allow. Move them once, then nothing outside the two prefixes is needed:

```bash
aws s3 mv s3://<labels-bucket>/ s3://<labels-bucket>/labels/ --recursive --exclude "*" --include "*.svg" --exclude "*/*"
```

```sql
-- shiphub DB: point stored label keys at the new location
UPDATE shipments
SET label_url = jsonb_set(label_url::jsonb, '{key}', to_jsonb('labels/' || (label_url::jsonb->>'key')))::text
WHERE label_url LIKE '{%' AND label_url::jsonb->>'key' NOT LIKE '%/%';
```

## IAM

Least privilege, one policy per service. No `*` actions and no `*` resources:

| Principal | Actions | Resource |
| :--- | :--- | :--- |
| shiphub-api (web) | `sqs:SendMessage`, `sqs:GetQueueAttributes` (readiness check, see [health.md](health.md)) | `shiphub-queue`, `tracking-result-queue` |
| shiphub-api (web) | `s3:PutObject`, `s3:GetObject` | `arn:aws:s3:::<labels-bucket>/labels/*`, `arn:aws:s3:::<labels-bucket>/manifests/*` |
| shiphub-api (worker) | `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility`, `sqs:GetQueueAttributes` | `shiphub-queue` |
| shiphub-tracking (worker) | `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility`, `sqs:GetQueueAttributes` | `tracking-result-queue` |
| shiphub-tracking (api) | `sqs:GetQueueAttributes` (readiness check only; it never reads or sends messages) | `tracking-result-queue` |
| Operators | `sqs:StartMessageMoveTask`, `sqs:ReceiveMessage`, `sqs:GetQueueAttributes` | both DLQs |

No service gets `s3:DeleteObject`, `s3:PutObjectAcl`, `s3:PutBucketPolicy` or `s3:ListBucket`.
The presigned URL works only because the API's own role has `s3:GetObject`; it does not widen access.

The keys go in Docker secrets (`secrets/aws_access_key`, `secrets/aws_secret_key`) or the env file,
never in `*.env.example`. If a key leaks, deactivate it in IAM first, then create a new one.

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
