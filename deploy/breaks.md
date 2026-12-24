# Day 42 breaks: what each one should show

Three deliberate failures, run **one at a time** with `deploy/scripts/break.sh`,
each followed by its fix. Every break and every fix ends with
`verify.sh all`, so the evidence shows which level went red first and that the
same levels are green after the fix. This page is the **prediction**, written
before the run; the runbook records what actually happened.

| | Break 1: permission | Break 2: wrong config | Break 3: telemetry permission |
|---|---|---|---|
| Command | `break.sh permission` | `break.sh config` | `break.sh telemetry` |
| Change | `sqs:SendMessage` removed by hand from the inline policy `shiphub-api` on `shiphub-api-task` | api-worker revision with `API_URL=http://api.shiphub.local:3001` (the api listens on 3000) | managed policy `shiphub-telemetry` detached from `shiphub-api-task` |
| Passes anyway | ECS, ALB health, api readiness (it checks `sqs:GetQueueAttributes`, still allowed); the label is still sold | the rollout COMPLETES; every health check; `deploy:check` (its rule accepts any port) | the api keeps serving (the collector is not essential); the journey still passes |
| First red | level 3 journey: `history served by the Tracking Service` | level 3 journey: `seller told DELIVERED live (Socket.IO)` | level 4 telemetry, traces: `no X-Ray segment from shiphub-api` |
| Signal | `/shiphub/api` error `Booking confirmation publish failed` (`booking.publish.failed`), then carrier webhooks refused | `/shiphub/api-worker` error `[SocketNotify] Error reaching shiphub-api: fetch failed` | `/shiphub/otel-collector` (stream `api/…`) AccessDenied from the `awsxray` and `awsemf` exporters; alarm `shiphub-telemetry-missing` after 3 minutes |
| Message | `… assumed-role/shiphub-api-task/… is not authorized to perform: sqs:sendmessage …` | `fetch failed` | `… is not authorized to perform: xray:PutTraceSegments …` |
| Who knew | nobody but the logs: CloudFormation drift turns `MODIFIED` | nobody: a correct-looking deploy | the alarm and level 4 |
| Fix | `break.sh permission-fix` (drift `IN_SYNC` again) | `break.sh config-fix` (back to the 3000 revision, broken ones deregistered) | `break.sh telemetry-fix` |
| Prevention | the role only changes through `infra/shiphub.yml`; drift detection before every deploy | `deploy:check` now requires the exact address `http://api.shiphub.local:3000` (done after the break); the journey is part of every deploy | the alarm stays; level 4 is part of every deploy |

## Timing the IAM changes

IAM is eventually consistent. `break.sh` notes the moment of the IAM call and
then reads the logs:

- **Break 1:** the last `tracking.event.published` still allowed and the
  first denial after the call. The change applied between the two. The journey
  makes the calls, so the first denial can only be as early as the first
  publish (a few seconds after the label is bought).
- **Break 3:** the first denial in the api collector's log stream. The collector
  sends metrics every 60 s and spans as requests arrive, so this is an upper
  bound with a resolution of about a minute.
- **Fixes:** the last denial after the call (and, for break 1, the first publish
  allowed again).

## Rules while breaking

- One break at a time: its fix and a green `verify.sh all` before the next.
- Break 1 edits IAM outside CloudFormation on purpose. The fix puts back the
  exact action; the drift check proves the role matches the template again.
- Evidence goes to `evidence/day-42/break-<n>/`. The account ID is masked
  everywhere, including role ARNs inside AccessDenied messages.
