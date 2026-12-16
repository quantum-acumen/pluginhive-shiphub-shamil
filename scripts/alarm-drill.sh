#!/usr/bin/env bash
# Triggers the CloudWatch alarms for real and prints their state history,
# for the ALARM -> OK evidence. See docs/architecture/alerting.md.
#
#   scripts/alarm-drill.sh depth   [count]  # send drill messages to the tracking queue
#   scripts/alarm-drill.sh dlq               # put one drill message in the tracking DLQ
#   scripts/alarm-drill.sh clear-dlq         # delete only drill messages from the DLQ
#   scripts/alarm-drill.sh status            # current state of every shiphub alarm
#   scripts/alarm-drill.sh history <alarm>   # state changes of one alarm
#
# Needs the AWS CLI with credentials that can send to and receive from the
# queues and read CloudWatch alarms. Queue URLs come from the env file.
set -euo pipefail

ENV_FILE=${ENV_FILE:-env/development.env}
TRACKING_QUEUE_URL=${SHIPMENT_TRACKING_QUEUE_URL:-$(grep -E '^SHIPMENT_TRACKING_QUEUE_URL=' "$ENV_FILE" | cut -d= -f2-)}
TRACKING_DLQ_URL=${TRACKING_DLQ_URL:-}
DRILL_MARKER='"alarmDrill":true'

tracking_dlq_url() {
    # The DLQ is whatever the queue's RedrivePolicy points at, so the drill
    # never guesses a name. Set TRACKING_DLQ_URL to override.
    if [ -n "$TRACKING_DLQ_URL" ]; then echo "$TRACKING_DLQ_URL"; return; fi
    local arn
    arn=$(aws sqs get-queue-attributes --queue-url "$TRACKING_QUEUE_URL" --attribute-names RedrivePolicy \
        --query Attributes.RedrivePolicy --output text | grep -o 'arn:aws:sqs:[^"]*' || true)
    if [ -z "$arn" ]; then
        echo "${TRACKING_QUEUE_URL##*/} has no RedrivePolicy; set TRACKING_DLQ_URL" >&2
        exit 1
    fi
    IFS=: read -r _ _ _ _ account name <<<"$arn"
    aws sqs get-queue-url --queue-name "$name" --queue-owner-aws-account-id "$account" --query QueueUrl --output text
}

drill_body() {
    # Not a valid tracking contract: if a worker reads it, it is a
    # PermanentError and deleted, never stored and never retried.
    printf '{%s,"sentAt":"%s"}' "$DRILL_MARKER" "$(date -u +%FT%TZ)"
}

case "${1:-}" in
    depth)
        count=${2:-60}
        echo "Sending $count drill messages to ${TRACKING_QUEUE_URL##*/}."
        echo "Stop the consumer first so they pile up: docker compose stop tracking-worker"
        for ((i = 0; i < count; i += 10)); do
            entries=$(for ((j = i; j < i + 10 && j < count; j++)); do printf '{"Id":"m%d","MessageBody":"%s"},' "$j" "$(drill_body | sed 's/"/\\"/g')"; done)
            aws sqs send-message-batch --queue-url "$TRACKING_QUEUE_URL" --entries "[${entries%,}]" >/dev/null
        done
        echo "Done. ALARM after ~5 min; then: docker compose start tracking-worker (drains them -> OK)."
        ;;
    dlq)
        TRACKING_DLQ_URL=$(tracking_dlq_url)
        aws sqs send-message --queue-url "$TRACKING_DLQ_URL" --message-body "$(drill_body)" >/dev/null
        echo "One drill message in ${TRACKING_DLQ_URL##*/}. ALARM within ~1-2 min; then run: $0 clear-dlq"
        ;;
    clear-dlq)
        TRACKING_DLQ_URL=$(tracking_dlq_url)
        # Deletes drill messages only; real DLQ messages become visible again.
        while :; do
            handles=$(aws sqs receive-message --queue-url "$TRACKING_DLQ_URL" --max-number-of-messages 10 \
                --visibility-timeout 5 --wait-time-seconds 2 \
                --query "Messages[?contains(Body, 'alarmDrill')].ReceiptHandle" --output text)
            [ -z "$handles" ] || [ "$handles" = "None" ] && break
            for handle in $handles; do
                aws sqs delete-message --queue-url "$TRACKING_DLQ_URL" --receipt-handle "$handle"
                echo "deleted one drill message"
            done
        done
        echo "OK within ~1-2 min once the DLQ is empty."
        ;;
    status)
        aws cloudwatch describe-alarms --alarm-name-prefix shiphub- \
            --query 'MetricAlarms[].[AlarmName,StateValue,StateUpdatedTimestamp]' --output table
        ;;
    history)
        aws cloudwatch describe-alarm-history --alarm-name "${2:?alarm name}" --history-item-type StateUpdate \
            --query 'AlarmHistoryItems[].[Timestamp,HistorySummary]' --output table
        ;;
    *)
        sed -n '2,12p' "$0"; exit 1 ;;
esac
