# Decision record: service boundary (Tracking vs Order)

Status: accepted · Iteration 7

## Decision
Tracking history is split out of the Order service (`shiphub-api`) into its own
service, `shiphub-tracking`. The Order service keeps everything about *buying*
a shipment; the Tracking service owns the *history of what happened to it*.

## What stays in the Order service
- Shipping quotes, label purchase, carrier booking, carrier webhooks intake.
- The `shipments` row and its current `status` (mirrors the carrier status).
- Item status (rigid values, e.g. `IN_TRANSIT`) in MongoDB, and Socket.IO pushes.
- Label and manifest files in the private S3 bucket and signed links for sellers.

## What moves to the Tracking service
- Tracking event history (`tracking_events`) and the per-shipment projection
  (`tracked_shipments`: latest status, tracking number, last tracked time).
- The read API `GET /internal/v1/shipments/:shipmentId/tracking`.

## Data ownership
| Data | Owner | Store |
|---|---|---|
| shipments, quotes, orders, items | Order service | Postgres `shiphub` + Mongo |
| tracking events, tracked shipments | Tracking service | Postgres `shiphub_tracking` (own database) |

Neither service reads the other's database. The only coupling is the message
contract in `docs/contracts/tracking-events-v1.md` and the HTTP read API.

The Order service still keeps its own copy of the events on
`shipments.tracking_events`. It is written by its own worker and by on-demand
carrier refresh, and is used only as the fallback described below. Removing it
would make the history query fail whenever the Tracking Service is down.

## Communication
- Order -> Tracking: asynchronous SQS message (`SHIPMENT.TRACKING_UPDATED`, v1),
  published to the Tracking service's own queue `SHIPMENT_TRACKING_QUEUE_URL`.
- The Order service also publishes the same message to its own worker queue
  `SHIPMENT_WEBHOOK_QUEUE_URL`. Two queues, not one, because two consumers on one
  SQS standard queue would *split* messages instead of both receiving them.
- Browser -> Order service -> GraphQL `shipmentTracking(shipmentId)`.
- Order -> Tracking: synchronous HTTP **read** for that query only.
  `shiphub-api` calls `GET http://tracking-api:3001/internal/v1/shipments/:shipmentId/tracking`
  (`shiphub-api/src/modules/shipments/tracking/tracking-service.client.js`) with `x-internal-key` and
  `x-correlation-id`, and a timeout of `TRACKING_SERVICE_TIMEOUT_MS` (default 1500 ms).
  - Shipment status, carrier and tracking number still come from the Order
    service, which is the source of truth for the shipment.
  - Event history comes from the Tracking Service.
  - **Fallback:** on timeout, network error, non-2xx answer, or `404` (the first
    event has not been consumed yet), the API logs `tracking.history.fallback`
    and returns the copy it keeps on `shipments.tracking_events`. The response
    says which one was used in `historySource` (`TRACKING_SERVICE` or `ORDER_FALLBACK`).
- `tracking-api` is not published on the host; it is reachable only on the
  compose network and rejects requests without the shared `INTERNAL_API_KEY`.
- Both services read/write `x-correlation-id` (HTTP header and message field).

## Why this boundary
- Tracking is write-heavy and bursty (every carrier scan); purchasing is not.
  Separating them lets each scale and fail independently.
- Tracking history can be rebuilt/replayed without touching orders or money flow.
- A bug or outage in tracking must not block a seller buying a label.

## Rejected alternatives
- Shared database: simpler, but hides coupling and blocks independent schema changes.
- One shared queue with two consumers: messages would be split, not copied.
- Synchronous HTTP from Order to Tracking on the **write** path: couples label
  purchase availability to tracking uptime. Writes stay on SQS. Only the
  history read is synchronous, and it has a timeout and a fallback.
