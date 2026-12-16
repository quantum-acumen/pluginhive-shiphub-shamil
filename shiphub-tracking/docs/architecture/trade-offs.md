# Trade-offs of splitting tracking out

| Trade-off | What can go wrong | How ShipHub handles it |
|---|---|---|
| Eventual consistency | The Tracking Service can briefly have fewer events than the Order service. | `shipmentTracking` takes status from the Order service (source of truth) and history from the Tracking Service. Right after purchase, before the first event is consumed, Tracking answers `404` and the API serves the order copy (`historySource: ORDER_FALLBACK`). Delay is seconds. |
| Two copies of status | Statuses could drift. | Both mirror the carrier status unchanged, and both are driven by the same event. |
| Tracking Service down or slow | History read fails or hangs. | The API waits at most `TRACKING_SERVICE_TIMEOUT_MS` (1500 ms), logs `tracking.history.fallback`, and returns the order copy with `historySource: ORDER_FALLBACK`. Events wait in the tracking queue (not lost) and are processed when it returns. Buying labels is unaffected. |
| Synchronous read coupling | Every history view now makes one HTTP call to another service. | Read-only, internal network, bounded by the timeout, never on the purchase path. |
| Refresh from carrier | `refresh: true` pulls events into the Order service only. | Status updates at once. The same scans reach the Tracking Service through the carrier's webhooks, so history catches up in seconds. |
| Order service down | No new events. | Carrier webhooks are retried by the carrier outbox; Tracking keeps serving existing history. |
| Duplicate messages | SQS is at-least-once. | `(shipment_id, event_id)` is the primary key of `tracking_events`; a repeated event for the same shipment is a no-op. An event ID reused on another shipment is still stored. |
| Out-of-order messages | An older scan arrives after a newer one. | The projection only updates when `occurredAt` is newer or equal. |
| Dual publish | One queue publish succeeds and the other fails. | The API throws, so the carrier webhook is retried; consumers are idempotent so the retry is safe. |
| Poison messages | An invalid message loops. | Invalid JSON or contract is a `PermanentError`: deleted and logged at once. Temporary failures retry with backoff and move to the queue's DLQ after `maxReceiveCount` (see `docs/architecture/events.md`). |
| Operational cost | One more service, DB, queue, and pipeline. | Same Dockerfile pattern, shared compose, health endpoints, CI runs its tests. |
| Latency | Extra hop (SQS) adds delay. | Acceptable for tracking, not used for purchase. |
| Debugging across services | A request now touches two logs. | `x-correlation-id` appears in logs of both services and is forwarded on the history read. |
| Internal API exposure | The read API could be reached from outside. | Port 3001 is not published; `/internal/v1` requires `x-internal-key`. |
