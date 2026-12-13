# Debugging finding: tracking service never received usable events

## Symptom
The tracking service started, `/health` looked fine, but `tracked_shipments` and
`tracking_events` stayed empty (and the service was unreachable on its mapped port).

## How it was found
By tracing the code path and comparing contracts; **not** from a live log session
(the Docker stack, SQS and S3 were not available while this was investigated).
1. Followed an event end to end: carrier -> API webhook -> SQS -> consumer.
2. Compared the message the API publishes with what the tracking validator accepts.
3. Compared `docker-compose.yml` with the tracking config.
A round-trip script (build message in API, validate in Tracking) reproduced the rejection.

## Root causes (three, independent)
1. **Contract mismatch.** The tracking validator required `type: 'tracking.updated'` and an
   `event.row` object; the API sends `type: 'SHIPMENT.TRACKING_UPDATED'` with `event.reference`.
   Every message was rejected, so nothing was stored.
2. **Shared queue.** The tracking worker and `shiphub-worker` read the same queue. SQS splits
   messages between competing consumers, so even valid events reached only one of them.
3. **Port mismatch.** Compose mapped `3001:3001` but the shared env block set `PORT: 3000`,
   so the container listened on a port that was not published.
Also: the DB name default had a typo (`shiphhub_tracking`) and `package.json` listed a bogus
`expres` dependency.

## Fix
- New v1 contract validator that accepts what the API publishes.
- API publishes to two queues; tracking reads `SHIPMENT_TRACKING_QUEUE_URL`.
- Compose sets `PORT: 3001` and `TRACKING_DATABASE` for the tracking services.
- Typos fixed. Tests added: validator unit tests and a cross-service contract test that
  builds a message with the API code and validates it with the Tracking code.

## Prevention
The cross-service test runs in CI, so a change to either side of the contract fails the build.
Next time, reproduce with the correlation ID: grep one id across both services' logs.
