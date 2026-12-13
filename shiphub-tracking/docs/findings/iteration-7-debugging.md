# Debugging finding: tracking history stalls when the tracking worker stops

Live session on the e2e stack (`npm run test:stack`, real SQS queues), 2026-12-13.
Raw output: [iteration-7-evidence/](iteration-7-evidence/). Correlation ID used: `debug-20261213T201147`.

## Failure injected
`docker compose -p shiphub_e2e stop tracking-worker`, then a label was bought
with `x-correlation-id: debug-20261213T201147` (shipment `738725b7-…`).

## What each signal showed

**1. `/health` (both 200: they did not see the failure)**
```
api:      {"success":true,"message":"ShipHub API is Healthy"}
tracking: {"success":true,"service":"shiphub-tracking","database":"connected"}
```
`tracking-api` is up and its database is fine; the broken part is the worker,
which has no health endpoint. Health checks alone could not find this.

**2. The symptom, from the API**
```
shipmentTracking: {"status":"LABEL_CREATED","historySource":"ORDER_FALLBACK", ...}
```
`ORDER_FALLBACK` means the Tracking Service had no record for the shipment
(404), so the API served its own copy. Status still correct; history now
depends on the order service's copy.

**3. One correlation ID across the logs**
```
grep debug-20261213T201147 in api, shiphub-worker, tracking-api, tracking-worker logs
api-1             ... [cid=debug-20261213T201147]: POST /graphql 200        (purchase)
shiphub-worker-1  ... [cid=debug-20261213T201147]: Shipment webhook processed
tracking-worker:  0 lines
```
The API accepted the purchase and published the event, and the order-side
worker consumed its copy from `shiphub-queue`. Nothing in `tracking-worker`: the
event never reached the tracking consumer. That narrows it to the tracking
queue or its consumer.

**4. The tracking queue**
```
{"ApproximateNumberOfMessages":"0","ApproximateNumberOfMessagesNotVisible":"2"}
```
Expected: 2 *visible* messages waiting for a stopped consumer. Found: 0 visible,
2 *in flight*, although no consumer was running.

## Root cause
The worker was stopped in the middle of a 20-second SQS long poll. SQS
delivered the two new events to that poll, whose process had just exited, and
hid them for the receive `VisibilityTimeout` (**120 s**,
`receiveTrackingEvents`). So:

- with the worker down, events are kept by SQS (not lost), but some can be
  invisible to everyone for up to 120 s;
- after a restart, the new worker cannot see them until that timeout expires.

## Recovery (observed)
`docker compose -p shiphub_e2e start tracking-worker` at 20:12:42. The
stranded messages became visible again and were processed at 20:13:51:
```
tracking-worker  [INFO] Tracking event processed { eventId: '6b77aa1f-…', correlationId: 'debug-20261213T201147',
                                                  shipmentId: '738725b7-…', duplicate: false }
```
tracking DB for the shipment:
```
 LABEL_CREATED | 21da0c5c-…               (carrier webhook request's own ID)
 BOOKED        | debug-20261213T201147    (the purchase request's ID)
 PICKED_UP     | dadd9859-…
 IN_TRANSIT    | 8adc1ef9-…
```
and the API went back to `historySource: TRACKING_SERVICE` with all four
events. Nothing was lost or duplicated.

Note: only the event created by the purchase carries the purchase's
correlation ID. Carrier events (`LABEL_CREATED`, `PICKED_UP`, …) arrive in
their own webhook requests with their own IDs; follow those by `shipmentId`.

## What would have found it sooner
- A health signal for the consumer, not just the API: queue depth and age of
  the oldest message (CloudWatch alarms on the tracking queue, added in
  iteration 8) would fire while `/health` stays green.
- The `ORDER_FALLBACK` source in `shipmentTracking` is itself a symptom worth
  counting (a metric or a warn log rate).

## Follow-ups
- Lower the receive `VisibilityTimeout` closer to the real processing time
  (events take milliseconds), so a stranded message returns in ~30 s, not 120 s.
- Stop the long poll before exit on `SIGTERM` (the abort signal exists; check
  `docker stop` gives the worker time to use it).

## Earlier contract bug (found by reading code, before this session)
The first version of the consumer rejected every message: the validator
expected `type: 'tracking.updated'` while the API sends
`SHIPMENT.TRACKING_UPDATED`; both services also read one shared queue, so SQS
split messages between them; and compose published port 3001 while the
container listened on 3000. Fixed with the v1 contract validator, a queue per
consumer, and the compose port. The cross-service e2e test now covers the
whole path.
