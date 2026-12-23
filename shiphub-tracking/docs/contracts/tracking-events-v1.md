# Message contract: `SHIPMENT.TRACKING_UPDATED` v1

Producer: `shiphub-api` · Consumer: `shiphub-tracking` (and `shiphub-worker`, which
reads its own copy). Code: `shiphub-api/src/modules/shipments/tracking/tracking-event.contract.js`
(producer) and `shiphub-tracking/src/contracts/tracking-event.v1.js` (consumer).

## Envelope
| Field | Type | Required | Notes |
|---|---|---|---|
| `version` | number | yes | Always `1`. Consumers reject other versions. |
| `type` | string | yes | Always `SHIPMENT.TRACKING_UPDATED`. |
| `carrierCode` | string | yes | e.g. `MOCK_EXPRESS`, `SWIFT_POST`. |
| `correlationId` | string | no* | Request that caused the event. *Always set by the API. |
| `event` | object | yes | See below. |

## `event`
| Field | Type | Required | Notes |
|---|---|---|---|
| `eventId` | string | yes | Unique and stable; used to drop duplicates. |
| `reference` | string | yes | Shipment reference (`shipment_reference`). |
| `shipmentId` | UUID | yes | Order-service `shipments.id`. |
| `itemId` | string | yes | Item the shipment belongs to. |
| `trackingNumber` | string | no | Carrier tracking number. |
| `status` | string | yes | Carrier status unchanged, or `BOOKED`. |
| `occurredAt` | ISO-8601 | yes | When it happened at the carrier. |
| `description` | string | no | |
| `location` | string | no | |

Allowed `status`: `BOOKED`, `LABEL_CREATED`, `PICKED_UP`, `IN_TRANSIT`,
`AT_TRANSIT_HUB`, `AT_DESTINATION_HUB`, `OUT_FOR_DELIVERY`,
`DELIVERY_ATTEMPT_FAILED`, `RETURN_INITIATED`, `DELIVERED`, `RETURNED`, `CANCELLED`.

## Example
```json
{
  "version": 1,
  "type": "SHIPMENT.TRACKING_UPDATED",
  "carrierCode": "MOCK_EXPRESS",
  "correlationId": "7b1c0c3e-5d1e-4a53-9b0e-2f7f7c6f0d11",
  "event": {
    "eventId": "evt-123",
    "reference": "SHP-123",
    "shipmentId": "3f2b7c1e-8a44-4d8e-9a55-1c2d3e4f5a6b",
    "itemId": "11",
    "trackingNumber": "TRK123",
    "status": "IN_TRANSIT",
    "occurredAt": "2026-12-13T08:00:00.000Z",
    "description": "Left hub",
    "location": "Kochi"
  }
}
```

## Versioning rules
- Adding an optional field is compatible and does not change `version`.
- Removing/renaming a field, changing a type, or changing meaning = new `version` (2).
- During a rollout the consumer must support v1 and v2 together before the producer switches.
- Messages the consumer cannot validate are not acked; configure a dead-letter queue on the tracking queue.

## Correlation ID
- HTTP: header `x-correlation-id`. Each service uses the incoming value (if 8-100 chars of
  `A-Z a-z 0-9 . _ : -`) or creates a UUID, and returns it in the response header.
- Messages: `correlationId` field. The Tracking service logs `[cid=...]` and stores it in
  `tracking_events.correlation_id`.
- Carrier-originated events: carriers do not send the id back, so the API creates one when it
  accepts the webhook and carries it from there.

## Configuration (no secrets in git or images)
| Variable | Service | Purpose |
|---|---|---|
| `SHIPMENT_WEBHOOK_QUEUE_URL` | api, worker | Queue read by `shiphub-worker`. |
| `SHIPMENT_TRACKING_QUEUE_URL` | api (publish), tracking-worker (consume) | Queue read by the tracking service. |
| `TRACKING_DATABASE` | tracking | Database name, default `shiphub_tracking`. |
| `PORT` | tracking | `3001` (API is `3000`). |
| `AWS_*`, `PG_ROOT_PASS_FILE` | all | Come from Docker secrets / env, never from the image. |

`SHIPMENT_RESULT_QUEUE_URL` is no longer used.

## Running both services
```
cp env/development.env.example env/development.env   # fill queue URLs, bucket
node scripts/init-env.mjs                            # creates local secrets
docker compose up --build
curl localhost:3000/health   # order service
docker compose exec tracking-api wget -qO- http://127.0.0.1:3001/health   # tracking service (port not published)
```
Create two SQS queues (webhook + tracking), each with a dead-letter queue.
