## Iteration 7 review: proof for the cross-service test and the debugging finding

Run locally on the e2e stack (`npm run test:stack`) against real SQS queues in ap-southeast-2.

### Cross-service e2e (`E2E_REQUIRE_CROSS_SERVICE=1 npm run test:cross-service`)
```
ok 1 - API is healthy
# item: 11}
# shipmentTracking: {"shipmentId":"3be3860c-0d18-49fd-a512-98cc7c4f14e3","status":"LABEL_CREATED","historySource":"TRACKING_SERVICE","events":[{"eventId":"6d9c3bfb-c8cd-4355-8d6d-df3a0cd12c98","status":"LABEL_CREATED","occurredAt":"2026-12-13T20:08:34.063Z"},{"eventId":"43e19598-749b-4902-843c-41f0e6477e60","status":"BOOKED","occurredAt":"2026-12-13T20:08:34.088Z"}]}
# tracking-worker lines with e2e-2c59de28-6686-4dfe-ad54-3860d2d7b44f:
# tracking-worker-1  |   correlationId: 'e2e-2c59de28-6686-4dfe-ad54-3860d2d7b44f',
ok 2 - label purchase reaches the Tracking Service and the API reads history from it
ok 3 - tracking-worker logged the same correlation id
# fallback answered in 170ms: {"shipmentId":"3be3860c-0d18-49fd-a512-98cc7c4f14e3","status":"LABEL_CREATED","historySource":"ORDER_FALLBACK","events":[{"eventId":"6d9c3bfb-c8cd-4355-8d6d-df3a0cd12c98","status":"LABEL_CREATED","occurredAt":"2026-12-13T20:08:34.063Z"},{"eventId":"43e19598-749b-4902-843c-41f0e6477e60","status":"BOOKED","occurredAt":"2026-12-13T20:08:34.088Z"}]}
ok 4 - API falls back to the order copy when the Tracking Service is down
# tests 4
# pass 4
# fail 0
```

### `/health` outputs
```
api:      {"success":true,"message":"ShipHub API is Healthy"}
tracking: {"success":true,"service":"shiphub-tracking","database":"connected"}
```

### Debugging session (tracking-worker stopped)
Full write-up: `shiphub-tracking/docs/findings/iteration-7-debugging.md`.
```
## 3. /health while broken
api:      {"success":true,"message":"ShipHub API is Healthy"}
tracking: {"success":true,"service":"shiphub-tracking","database":"connected"}
## 4. Symptom: shipmentTracking history
{"status":"LABEL_CREATED","historySource":"ORDER_FALLBACK","events":[{"status":"LABEL_CREATED"},{"status":"BOOKED"}]}
## 5. Tracking queue depth (SQS)
{"ApproximateNumberOfMessages":"0","ApproximateNumberOfMessagesNotVisible":"2"}
## 6. Log search for debug-20261213T201147 across services
shiphub-worker-1   | 2026-12-13T20:11:51.693294223Z [INFO] 2026-12-13T20:11:51.689Z [cid=debug-20261213T201147]: Shipment webhook processed {
shiphub-worker-1   | 2026-12-13T20:11:51.873537130Z   correlationId: 'debug-20261213T201147',
api-1              | 2026-12-13T20:11:51.124567744Z [INFO] 2026-12-13T20:11:51.124Z [cid=debug-20261213T201147]: POST /graphql 200
api-1              | 2026-12-13T20:11:51.201962055Z [INFO] 2026-12-13T20:11:51.201Z [cid=debug-20261213T201147]: POST /graphql 200
api-1              | 2026-12-13T20:11:51.225168994Z [INFO] 2026-12-13T20:11:51.224Z [cid=debug-20261213T201147]: POST /graphql 200
api-1              | 2026-12-13T20:11:51.259768676Z [INFO] 2026-12-13T20:11:51.259Z [cid=debug-20261213T201147]: POST /graphql 200
api-1              | 2026-12-13T20:11:51.284353671Z   idempotencyKey: 'debug-debug-20261213T201147',
api-1              | 2026-12-13T20:11:51.614158611Z [INFO] 2026-12-13T20:11:51.613Z [cid=debug-20261213T201147]: POST /graphql 200
(tracking-worker lines with debug-20261213T201147: 0)
## 7. Fix: tracking-worker started again
## 9. ~2 min after restart (receive VisibilityTimeout = 120 s)
queue: {"ApproximateNumberOfMessages":"0","ApproximateNumberOfMessagesNotVisible":"0"}
tracking-worker lines with debug-20261213T201147:
tracking-worker-1  | 2026-12-13T20:13:51.768055968Z [INFO] 2026-12-13T20:13:51.767Z: Tracking event processed {
tracking-worker-1  | 2026-12-13T20:13:51.768124129Z   eventId: '6b77aa1f-8fbd-47dd-b02e-9f6d38489322',
tracking-worker-1  | 2026-12-13T20:13:51.768130802Z   correlationId: 'debug-20261213T201147',
tracking-worker-1  | 2026-12-13T20:13:51.768137384Z   shipmentId: '738725b7-69ba-4f1f-a502-fe1f92223b9a',
tracking-worker-1  | 2026-12-13T20:13:51.768144207Z   duplicate: false
tracking-worker-1  | 2026-12-13T20:13:52.041310715Z [INFO] 2026-12-13T20:13:52.040Z: Tracking event stored {
tracking-worker-1  | 2026-12-13T20:13:52.041345421Z   eventId: 'fa3240ae-240d-4d63-bddb-fe5ae38a4768',
tracking-worker-1  | 2026-12-13T20:13:52.041348768Z   shipmentId: '3be3860c-0d18-49fd-a512-98cc7c4f14e3',
tracking-worker-1  | 2026-12-13T20:13:52.041354459Z   duplicate: false
tracking DB rows for the shipment:
    status     |            correlation_id            |        occurred_at         
---------------+--------------------------------------+----------------------------
 LABEL_CREATED | 21da0c5c-ab02-4ef2-bac9-a53020d62b8e | 2026-12-13 20:11:51.33+00
 BOOKED        | debug-20261213T201147                | 2026-12-13 20:11:51.364+00
 PICKED_UP     | dadd9859-b04c-4fba-9e7b-618245bbd73e | 2026-12-13 20:13:25.714+00
 IN_TRANSIT    | 8adc1ef9-4144-4764-9b45-d48c1de16a58 | 2026-12-13 20:14:37.781+00
(4 rows)
shipmentTracking: {"status":"IN_TRANSIT","historySource":"TRACKING_SERVICE","events":[{"status":"LABEL_CREATED"},{"status":"BOOKED"},{"status":"PICKED_UP"},{"status":"IN_TRANSIT"}]}
```

**Finding:** both `/health` endpoints stayed green while history stopped updating;
the API served `ORDER_FALLBACK`. Searching one correlation ID showed it in `api` and
`shiphub-worker` but not in `tracking-worker`. The tracking queue showed 0 visible and
2 in-flight messages with no consumer running: the worker was stopped mid long poll,
so SQS hid those two events for the receive visibility timeout (120 s). After restart
they were processed (correlation ID in the tracking-worker log and in `tracking_events`),
and history came back from the Tracking Service with all events.

### Fixes found while running it
- SQS/S3 clients now use the configured keys (Docker `*_FILE` secrets were ignored).
- E2E test: re-login on 401 (90 s tokens), picks a bookable item, clearer failures.
- e2e stack logs at `info` so the correlation-ID search works.
