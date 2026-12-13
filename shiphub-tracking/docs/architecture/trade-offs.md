# Trade-offs of splitting tracking out

| Trade-off | What can go wrong | How ShipHub handles it |
|---|---|---|
| Eventual consistency | The Tracking service can briefly show an older status than the Order service. | The shipment status in the Order service is the source of truth for the seller list; the history modal reads Tracking and merges. Delay is seconds. |
| Two copies of status | Statuses could drift. | Both mirror the carrier status unchanged, and both are driven by the same event. |
| Tracking service down | History unavailable. | Events wait in its own SQS queue (not lost) and are processed when it returns. Buying labels is unaffected. The GraphQL query returns an error for that field only. |
| Order service down | No new events. | Carrier webhooks are retried by the carrier outbox; Tracking keeps serving existing history. |
| Duplicate messages | SQS is at-least-once. | `eventId` is the primary key of `tracking_events`; repeats are a no-op. |
| Out-of-order messages | An older scan arrives after a newer one. | The projection only updates when `occurredAt` is newer or equal. |
| Dual publish | One queue publish succeeds and the other fails. | The API throws, so the carrier webhook is retried; consumers are idempotent so the retry is safe. |
| Poison messages | An invalid message loops. | Not acked; relies on a dead-letter queue (must be configured in AWS). |
| Operational cost | One more service, DB, queue, and pipeline. | Same Dockerfile pattern, shared compose, health endpoints, CI runs its tests. |
| Latency | Extra hop (SQS) adds delay. | Acceptable for tracking, not used for purchase. |
| Debugging across services | A request now touches two logs. | `x-correlation-id` appears in logs of both services. |
