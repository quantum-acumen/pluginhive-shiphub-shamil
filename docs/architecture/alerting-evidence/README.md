# CloudWatch alarm drill evidence (iteration 8)

Raw output of `scripts/alarm-drill.sh` against the deployed `shiphub-alarms`
stack (ap-southeast-2). Account IDs are masked as `<acct>`.

| File | Alarm | Trigger | ALARM | OK |
| :--- | :--- | :--- | :--- | :--- |
| [queue-depth-drill.txt](queue-depth-drill.txt) | `shiphub-tracking-queue-depth-high` | `tracking-worker` stopped, 60 drill messages | 2026-12-13 20:35:30 UTC (~6 min) | 20:49:30 UTC, ~2.5 min after the worker restarted |
| same run | `shiphub-tracking-queue-oldest-message-old` | same backlog, oldest message > 300 s | 20:40:35 UTC | 20:49:35 UTC |
| [dlq-drill.txt](dlq-drill.txt) | `shiphub-tracking-dlq-not-empty` | one drill message in `tracking-result-dlqueue` | 2026-12-14 04:58:36 UTC (~1.5 min) | 05:01:36 UTC, after `clear-dlq` |

## What the first run found

The DLQ half of `queue-depth-drill.txt` fails with `NonExistentQueue`, and
its DLQ alarm never left OK. The stack had been deployed against
`tracking-result-queue-dlq` and `shiphub-queue-dlq`, which do not exist: the
real DLQs are `tracking-result-dlqueue` and `shiphub-dlqueue`. An alarm on a
missing queue gets no data and stays OK forever, so it could never have fired.

Fixed by redeploying the stack with the real names (now the template
defaults) and by having the drill script read the DLQ from the queue's
`RedrivePolicy`. `dlq-drill.txt` is the rerun after the fix.

Once pointed at the right queue, `shiphub-webhook-dlq-not-empty` went to
ALARM straight away: `shiphub-dlqueue` held 210 real failed webhook messages
at the time. They were left untouched.
