#!/usr/bin/env bash
# Day 42: three deliberate failures, one at a time, each with its fix.
# Run a break, read what went red, run its fix, check it is green again.
#
#   break.sh permission       1. remove sqs:SendMessage from the api's task role
#                                by hand (CloudFormation does not know)
#   break.sh permission-fix      put it back; CloudFormation drift is IN_SYNC again
#   break.sh config           2. roll the api-worker onto API_URL port 3001: the
#                                deploy succeeds and every health check stays green
#   break.sh config-fix          back to the revision with port 3000
#   break.sh telemetry        3. detach shiphub-telemetry from the api's task role:
#                                its collector may no longer send spans or metrics
#   break.sh telemetry-fix       attach it again
#
# Every break and fix ends with `verify.sh all` (levels 1-4), so the evidence
# shows which check went red first and that the same checks are green after the
# fix. The two IAM breaks also measure how long the change took to apply: the
# time from the IAM call to the first call that saw it, read from the logs.
#
# Evidence: $EVIDENCE/break-<n>/ (verify.sh output in break-<n>/broken and
# break-<n>/fixed). The account ID is masked, also inside role ARNs.

# shellcheck disable=SC2154  # OUT_* stack outputs are set by load_outputs (lib.sh)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

API_ROLE=shiphub-api-task
API_POLICY=shiphub-api
REMOVED_ACTION=sqs:SendMessage
TELEMETRY_POLICY=shiphub-telemetry
BAD_API_URL=http://api.shiphub.local:3001
GOOD_API_URL=http://api.shiphub.local:3000
DENIED='"not authorized to perform"'   # AWS's words for an IAM denial, any service

dir_for() { echo "$EVIDENCE/break-$1"; }

# The whole post-deploy verification, its evidence kept apart per break.
# Never stops the break script: a red result is what a break is for.
post_deploy() {
    local out="$1"
    mkdir -p "$out"
    say "Post-deploy verification (verify.sh all) -> ${out#"$ROOT"/}"
    EVIDENCE="$out" "$ROOT/deploy/scripts/verify.sh" all || true
}

# Epoch milliseconds of the first (or last) log event matching a pattern
# since a time, or nothing. Optional 5th argument: a log stream prefix.
log_event_ms() {
    local which="$1" group="$2" pattern="$3" since_ms="$4" prefix="${5:-}" args=()
    [ -n "$prefix" ] && args=(--log-stream-name-prefix "$prefix")
    aws logs filter-log-events --log-group-name "$group" "${args[@]}" \
        --start-time "$since_ms" --filter-pattern "$pattern" \
        --query 'events[].timestamp' --output text 2>/dev/null \
        | tr '\t' '\n' | grep -E '^[0-9]+$' | sort -n | { [ "$which" = first ] && head -1 || tail -1; } || true
}

# "+12.3s after <what>" for an event time, or "not seen".
after() {
    local ms="$1" t0_ms="$2" what="$3"
    if [ -z "$ms" ]; then echo "not seen"; return; fi
    awk -v d="$((ms - t0_ms))" -v w="$what" 'BEGIN { printf "%+.1fs after %s\n", d / 1000, w }'
}

# The first denial message itself (masked by start_masking), for the PR.
first_denial_line() {
    local group="$1" since_ms="$2" prefix="${3:-}" args=()
    [ -n "$prefix" ] && args=(--log-stream-name-prefix "$prefix")
    aws logs filter-log-events --log-group-name "$group" "${args[@]}" \
        --start-time "$since_ms" --filter-pattern "$DENIED" --max-items 1 \
        --query 'events[0].message' --output text 2>/dev/null \
        | grep -o 'is not authorized to perform[^"\\]*' | head -1 || true
}

drift() {
    say "CloudFormation drift of $1 (does the stack know about the change?)"
    local id
    id="$(aws cloudformation detect-stack-resource-drift --stack-name "$STACK" --logical-resource-id "$1" \
        --query 'StackResourceDrift.[StackResourceDriftStatus, PropertyDifferences[].PropertyPath]' --output text)"
    echo "$id"
}

now_ms() { date +%s%3N; }

# ---------------------------------------------------------------- break 1

# Edit the inline policy: remove or add one action, nothing else changes.
edit_api_policy() {
    local mode="$1" tmp
    tmp="$(mktemp)"   # holds ARNs with the account ID: never in the evidence folder
    aws iam get-role-policy --role-name "$API_ROLE" --policy-name "$API_POLICY" \
        --query PolicyDocument --output json | node -e '
            const [mode, action] = process.argv.slice(1);
            const doc = JSON.parse(require("fs").readFileSync(0, "utf8"));
            const list = (a) => (Array.isArray(a) ? a : [a]);
            const sqs = doc.Statement.find((s) => list(s.Action).includes("sqs:GetQueueAttributes"));
            if (!sqs) throw new Error("no SQS statement in the policy");
            sqs.Action = list(sqs.Action).filter((a) => a !== action);
            if (mode === "add") sqs.Action.unshift(action);
            process.stdout.write(JSON.stringify(doc));
        ' "$mode" "$REMOVED_ACTION" > "$tmp"
    aws iam put-role-policy --role-name "$API_ROLE" --policy-name "$API_POLICY" --policy-document "file://$tmp"
    rm -f "$tmp"
    aws iam get-role-policy --role-name "$API_ROLE" --policy-name "$API_POLICY" \
        --query 'PolicyDocument.Statement[].Action' --output text | sed 's/^/  now allows: /'
}

cmd_permission() {
    load_outputs
    local out t0; out="$(dir_for 1)"; mkdir -p "$out"
    say "Break 1: remove $REMOVED_ACTION from $API_ROLE (inline policy $API_POLICY), by hand"
    t0="$(now_ms)"; echo "$t0" > "$out/changed-at-ms.txt"
    edit_api_policy remove
    echo "changed at $(date -u -d "@$((t0 / 1000))" +%H:%M:%SZ)"
    drift ApiTaskRole
    post_deploy "$out/broken"
    say "How long the removal took to apply (api log group, calls after the change)"
    local allowed denied
    allowed="$(log_event_ms last /shiphub/api '"tracking.event.published"' "$t0")"
    denied="$(log_event_ms first /shiphub/api "$DENIED" "$t0")"
    echo "last publish still allowed: $(after "$allowed" "$t0" 'the IAM call')"
    echo "first publish denied:       $(after "$denied" "$t0" 'the IAM call')"
    echo "denial: $(first_denial_line /shiphub/api "$t0")"
    echo "(The change applied between the two. 'Not seen' for allowed means the very first call was already denied.)"
}

cmd_permission_fix() {
    load_outputs
    local out t0; out="$(dir_for 1)"; mkdir -p "$out"
    say "Fix 1: put $REMOVED_ACTION back on $API_ROLE"
    t0="$(now_ms)"
    edit_api_policy add
    drift ApiTaskRole
    post_deploy "$out/fixed"
    say "How long the fix took to apply"
    echo "last publish still denied:  $(after "$(log_event_ms last /shiphub/api "$DENIED" "$t0")" "$t0" 'the IAM call')"
    echo "first publish allowed:      $(after "$(log_event_ms first /shiphub/api '"tracking.event.published"' "$t0")" "$t0" 'the IAM call')"
}

# ---------------------------------------------------------------- break 2

cmd_config() {
    load_outputs
    local out good bad tmp; out="$(dir_for 2)"; mkdir -p "$out"
    say "Would the offline plan check stop API_URL=$BAD_API_URL? (deploy:check rules, repo file)"
    (cd "$ROOT" && node --input-type=module -e '
        import { readFileSync } from "node:fs";
        import { checkTaskDefinition } from "./deploy/scripts/check-deploy-plan.mjs";
        const td = JSON.parse(readFileSync("deploy/task-definitions/api-worker.json", "utf8"));
        td.containerDefinitions[0].environment.find((e) => e.name === "API_URL").value = process.argv[1];
        const errors = checkTaskDefinition(td, { kind: "worker" });
        console.log(errors.length ? errors.join("\n") : "deploy:check: no error, the wrong value would be deployed");
    ' "$BAD_API_URL")

    good="$(task_definition_for api-worker)"
    tmp="$(mktemp)"
    say "Break 2: new api-worker revision with API_URL=$BAD_API_URL (the api listens on 3000)"
    bad="$(aws ecs describe-task-definition --task-definition "$good" --query taskDefinition --output json | node -e '
        const td = JSON.parse(require("fs").readFileSync(0, "utf8"));
        for (const k of ["taskDefinitionArn","revision","status","requiresAttributes","compatibilities","registeredAt","registeredBy","deregisteredAt"]) delete td[k];
        td.containerDefinitions[0].environment.find((e) => e.name === "API_URL").value = process.argv[1];
        process.stdout.write(JSON.stringify(td));
    ' "$BAD_API_URL" > "$tmp" && aws ecs register-task-definition \
        --cli-input-json "file://$tmp" --query taskDefinition.taskDefinitionArn --output text)"
    rm -f "$tmp"
    echo "good: ${good##*/}   broken: ${bad##*/}"
    aws ecs update-service --cluster "$CLUSTER" --service api-worker --task-definition "$bad" \
        --query 'service.serviceName' --output text >/dev/null

    say "Waiting for the rollout: it should COMPLETE, nothing in ECS sees a problem"
    local state=IN_PROGRESS i=0
    while [ "$state" = IN_PROGRESS ] && [ $((i += 1)) -le 60 ]; do
        sleep 15
        state="$(aws ecs describe-services --cluster "$CLUSTER" --services api-worker \
            --query "services[0].deployments[?taskDefinition=='$bad'] | [0].rolloutState" --output text)"
    done
    echo "rollout of ${bad##*/}: $state"
    post_deploy "$out/broken"
    say "What the api-worker logged (first error since the break)"
    aws logs filter-log-events --log-group-name /shiphub/api-worker --start-time "$(( ($(date +%s) - 1800) * 1000 ))" \
        --filter-pattern '"SocketNotify"' --max-items 3 --query 'events[].message' --output text 2>/dev/null \
        | tr '\t' '\n' | head -3
}

cmd_config_fix() {
    load_outputs
    local out good="" arn url; out="$(dir_for 2)"; mkdir -p "$out"
    say "Fix 2: back to the newest api-worker revision on $GOOD_API_URL; deregister the broken ones"
    for arn in $(aws ecs list-task-definitions --family-prefix shiphub-api-worker --sort DESC --query 'taskDefinitionArns' --output text); do
        url="$(aws ecs describe-task-definition --task-definition "$arn" \
            --query "taskDefinition.containerDefinitions[0].environment[?name=='API_URL'] | [0].value" --output text)"
        if [ "$url" = "$BAD_API_URL" ]; then
            aws ecs deregister-task-definition --task-definition "$arn" --query 'taskDefinition.[family,revision,status]' --output text
        elif [ -z "$good" ] && [ "$url" = "$GOOD_API_URL" ]; then
            good="$arn"
        fi
    done
    [ -n "$good" ] || die "no api-worker revision with $GOOD_API_URL: run deploy.sh register"
    aws ecs update-service --cluster "$CLUSTER" --service api-worker --task-definition "$good" \
        --query 'service.serviceName' --output text >/dev/null
    # Not `ecs wait services-stable`: it returns as soon as running = desired,
    # while the rollout is still IN_PROGRESS (level 1 then fails on it).
    local state=IN_PROGRESS i=0
    while [ "$state" = IN_PROGRESS ] && [ $((i += 1)) -le 60 ]; do
        sleep 15
        state="$(aws ecs describe-services --cluster "$CLUSTER" --services api-worker \
            --query "services[0].deployments[?taskDefinition=='$good'] | [0].rolloutState" --output text)"
    done
    [ "$state" = COMPLETED ] || die "api-worker rollout of ${good##*/} is $state, not COMPLETED"
    echo "api-worker back on ${good##*/} (rollout COMPLETED)"
    post_deploy "$out/fixed"
}

# ---------------------------------------------------------------- break 3

policy_arn() { echo "arn:aws:iam::$AWS_ACCOUNT_ID:policy/$TELEMETRY_POLICY"; }

attached() {
    aws iam list-attached-role-policies --role-name "$API_ROLE" \
        --query 'AttachedPolicies[].PolicyName' --output text | sed 's/^/  attached to '"$API_ROLE"': /'
}

cmd_telemetry() {
    load_outputs
    local out t0 denied; out="$(dir_for 3)"; mkdir -p "$out"
    say "Break 3: detach $TELEMETRY_POLICY from $API_ROLE (the api's collector loses X-Ray and EMF)"
    t0="$(now_ms)"
    aws iam detach-role-policy --role-name "$API_ROLE" --policy-arn "$(policy_arn)"
    attached
    say "Waiting for the api's collector to be refused (it exports every scrape, 60 s)"
    for ((i = 1; i <= 40; i++)); do
        denied="$(log_event_ms first /shiphub/otel-collector "$DENIED" "$t0" api)"
        [ -n "$denied" ] && break
        sleep 15
    done
    echo "first export denied: $(after "$denied" "$t0" 'the IAM call')"
    echo "denial: $(first_denial_line /shiphub/otel-collector "$t0" api)"
    say "The api itself (orders must not notice: the collector is not essential)"
    aws ecs describe-services --cluster "$CLUSTER" --services api \
        --query 'services[0].[serviceName, runningCount, desiredCount]' --output text
    post_deploy "$out/broken"
    say "Alarm shiphub-telemetry-missing (3 x 60 s periods with fewer than 6 services reporting)"
    aws cloudwatch describe-alarms --alarm-names shiphub-telemetry-missing \
        --query 'MetricAlarms[0].[StateValue, StateUpdatedTimestamp, StateReason]' --output text
}

cmd_telemetry_fix() {
    load_outputs
    local out t0; out="$(dir_for 3)"; mkdir -p "$out"
    say "Fix 3: attach $TELEMETRY_POLICY to $API_ROLE again"
    t0="$(now_ms)"
    aws iam attach-role-policy --role-name "$API_ROLE" --policy-arn "$(policy_arn)"
    attached
    say "Waiting until the collector stops being refused (2 quiet minutes)"
    local last quiet=0
    for ((i = 1; i <= 40 && quiet < 2; i++)); do
        sleep 60
        last="$(log_event_ms last /shiphub/otel-collector "$DENIED" "$t0" api)"
        if [ -z "$last" ] || [ "$last" -lt "$(( $(now_ms) - 60000 ))" ]; then quiet=$((quiet + 1)); else quiet=0; fi
    done
    echo "last export denied: $(after "$last" "$t0" 'the IAM call')"
    post_deploy "$out/fixed"
    aws cloudwatch describe-alarms --alarm-names shiphub-telemetry-missing \
        --query 'MetricAlarms[0].[StateValue, StateUpdatedTimestamp]' --output text
}

main() {
    local cmd="${1:-}"
    case "$cmd" in
        permission|permission-fix|config|config-fix|telemetry|telemetry-fix) ;;
        *) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 2 ;;
    esac
    start_masking
    local n; case "$cmd" in permission*) n=1 ;; config*) n=2 ;; *) n=3 ;; esac
    mkdir -p "$(dir_for "$n")"
    timed "break.sh $cmd" "cmd_${cmd//-/_}" 2>&1 | mask | tee "$(dir_for "$n")/${cmd}.txt"
}

main "$@"
