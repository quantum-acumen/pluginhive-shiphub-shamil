#!/usr/bin/env bash
# Post-deploy verification (deploy/verification-levels.md). Each check saves
# its evidence (account ID masked) to $EVIDENCE (default evidence/day-41).
#
#   verify.sh all           levels 1-4 in order; stops at the FIRST failure,
#                           prints it and exits 1                            -> 15-post-deploy.txt
#     level 1  services     all 6 on this commit: desired = running, rollout COMPLETED -> 05-services.txt
#     level 2  targets      ALB targets: at least one, all healthy           -> 06-targets.txt
#              ready        api readiness (postgres, mongo, sqs up), tracking-api
#                           and carrier from inside the VPC, every service's
#                           PostgreSQL connection over TLS                   -> 07-ready.txt
#              internal     /internal and /metrics are 404 through the ALB, and
#                           the tasks' own public IPs do not answer          -> 08-internal-blocked.txt
#     level 3  journey      order -> label -> DELIVERED -> seller told live  -> 09-journey.txt
#     level 4  telemetry    this run's correlation ID in all 6 log groups, spans
#                           from all 6 services in X-Ray, this run's data points
#                           in CloudWatch                                    -> 14-telemetry.txt
#   verify.sh telemetry [--check logs|traces|metrics] [--correlation-id <id>]
#                       [--since <epoch s>] [--timeout <s>]
#                           level 4 alone; defaults to the last journey. Honesty:
#                           logs/traces with an ID that never ran, and metrics
#                           with --since after the journey, must FAIL.
#   verify.sh logs [id]     one Logs Insights query for one correlation ID   -> 10-logs-insights.txt
#   verify.sh metrics       AWS metric baseline per service                  -> 11-metrics-baseline.md
#   verify.sh age           how long the stack has billed; fails past MAX_HOURS
#                           (default 8): run it before ending a session
#   verify.sh nothing-left  after teardown: nothing billed per hour remains  -> 13-teardown.txt

# shellcheck disable=SC2154  # OUT_* stack outputs are set by load_outputs (lib.sh)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

LOG_GROUPS=(/shiphub/api /shiphub/api-worker /shiphub/tracking-api /shiphub/tracking-worker /shiphub/carrier /shiphub/carrier-worker)

# A check's body runs in "{ ... } | evidence", a subshell: a variable set
# there never reaches the caller (Day 41: the checks passed on empty
# results). Each problem is printed as a FAIL line instead, and the check
# fails on the first FAIL line of its evidence file.
fail_line() { echo "FAIL  $*"; }
fail_if_any() {
    local first
    first="$(grep -m1 '^FAIL' "$EVIDENCE/$1" || true)"
    [ -z "$first" ] || die "${first#FAIL  }"
}

cmd_services() {
    load_outputs
    {
        echo "commit ${GIT_SHA:0:12}"
        printf '%-16s %-26s %-13s %7s %7s  %s\n' SERVICE TASK-DEFINITION IMAGE DESIRED RUNNING ROLLOUT
        for svc in "${SERVICES[@]}"; do
            local td desired running state image
            read -r td desired running state < <(aws ecs describe-services --cluster "$CLUSTER" --services "$svc" \
                --query "services[0].[taskDefinition, desiredCount, runningCount, deployments[?status=='PRIMARY'] | [0].rolloutState]" --output text 2>/dev/null || echo "None None None None")
            image="$(aws ecs describe-task-definition --task-definition "$td" --query 'taskDefinition.containerDefinitions[0].image' --output text 2>/dev/null || echo none)"
            printf '%-16s %-26s %-13s %7s %7s  %s\n' "$svc" "${td##*/}" "${image##*:}" "$desired" "$running" "$state" | sed 's/\([0-9a-f]\{12\}\)[0-9a-f]\{28\}/\1/'
            if [ "$td" = "None" ] || [ -z "$td" ]; then fail_line "$svc: service not found"
            elif [ "${image##*:}" != "$GIT_SHA" ]; then fail_line "$svc runs image ${image##*:}, not this commit ${GIT_SHA:0:12}"
            elif [ "$desired" = "0" ]; then fail_line "$svc: desired count is 0"
            elif [ "$desired" != "$running" ]; then fail_line "$svc: $running of $desired tasks running"
            elif [ "$state" != "COMPLETED" ]; then fail_line "$svc: rollout is $state, not COMPLETED"
            fi
        done
    } | evidence 05-services.txt cat
    fail_if_any 05-services.txt
}

cmd_targets() {
    load_outputs
    evidence 06-targets.txt aws elbv2 describe-target-health --target-group-arn "$OUT_ApiTargetGroupArn" \
        --query 'TargetHealthDescriptions[].[Target.Id, Target.Port, TargetHealth.State, TargetHealth.Description]' --output table
    local total unhealthy
    read -r total unhealthy < <(aws elbv2 describe-target-health --target-group-arn "$OUT_ApiTargetGroupArn" \
        --query "[length(TargetHealthDescriptions), length(TargetHealthDescriptions[?TargetHealth.State!='healthy'])]" --output text)
    [ "$total" -gt 0 ] || die "the api target group has no targets (empty is not healthy)"
    [ "$unhealthy" = "0" ] || die "$unhealthy of $total api target(s) not healthy"
}

# A short-lived task from the api's task definition, in the tasks security
# group, calls the private Cloud Map names. Its output lands in /shiphub/api.
PROBE='for (const u of ["http://api.shiphub.local:3000/health/ready", "http://tracking-api.shiphub.local:3001/health/ready", "http://carrier.shiphub.local:4000/health"]) {
  try { const r = await fetch(u, { signal: AbortSignal.timeout(5000) }); console.log("PROBE", u, r.status, await r.text()); }
  catch (e) { console.log("PROBE", u, "ERROR", e.message); } }'

cmd_ready() {
    load_outputs
    {
        say "api readiness through the ALB (http://<alb>/health/ready)"
        local ready
        ready="$(curl -s --max-time 10 "http://$OUT_AlbDnsName/health/ready" || true)"
        echo "$ready"
        for dep in postgres mongo sqs; do
            node -e 'const r = JSON.parse(process.argv[1] || "{}"); process.exit(r.checks?.[process.argv[2]]?.status === "up" ? 0 : 1)' "$ready" "$dep" 2>/dev/null \
                || fail_line "api readiness: $dep is not up"
        done

        say "tracking-api and carrier from inside the VPC (one-off probe task)"
        local td task
        td="$(task_definition_for api)"
        task="$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$td" \
            --network-configuration "$(network_config)" --started-by verify-ready \
            --overrides "$(node -e 'console.log(JSON.stringify({ containerOverrides: [{ name: "api", command: ["node", "--input-type=module", "-e", process.argv[1]] }] }))' "$PROBE")" \
            --query 'tasks[0].taskArn' --output text)"
        wait_for 2 ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task" || die "probe task did not stop"
        sleep 5   # let the log driver flush
        local probe
        probe="$(aws logs get-log-events --log-group-name /shiphub/api --log-stream-name "api/api/${task##*/}" \
            --query 'events[].message' --output text | tr '\t' '\n' | grep PROBE || true)"
        echo "${probe:-(no probe output: check /shiphub/api stream api/api/${task##*/})}"
        for u in tracking-api.shiphub.local:3001/health/ready carrier.shiphub.local:4000/health; do
            grep -q "PROBE http://$u 200 " <<< "$probe" || fail_line "${u%%.*} did not answer 200 from inside the VPC"
        done
        grep -q '"postgres":{"status":"up"' <<< "$(grep tracking-api <<< "$probe")" || fail_line "tracking-api readiness: postgres is not up"

        say "PostgreSQL connections (db.connected, TLS read from pg_stat_ssl on the server)"
        for g in "${LOG_GROUPS[@]}"; do
            local line
            line="$(aws logs filter-log-events --log-group-name "$g" --filter-pattern '"Connected to PostgreSQL"' \
                --start-time "$(( ($(date +%s) - 6 * 3600) * 1000 ))" --query 'events[-1].message' --output text 2>/dev/null)"
            printf '%-26s %s\n' "$g" "${line:-(none in the last 6 h)}"
            grep -q '"tls":"TLSv1\.[23]"\|(tls: TLSv1\.[23])' <<< "$line" || fail_line "$g: no PostgreSQL connection over TLS logged"
        done
    } | evidence 07-ready.txt cat
    fail_if_any 07-ready.txt
}

cmd_internal() {
    load_outputs
    {
        say "Through the ALB: internal paths must answer 404"
        for p in /internal/items/updated /internal/carriers/rates-changed /internal /metrics /metrics/x; do
            for method in GET POST; do
                local code
                code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X "$method" "http://$OUT_AlbDnsName$p")"
                printf '%-6s %-36s %s\n' "$method" "$p" "$code"
                [ "$code" = "404" ] || fail_line "$method $p answered $code through the ALB, not 404"
            done
        done

        say "The tasks' own public IPs must not answer (security group: ALB only)"
        for svc in api tracking-api carrier; do
            local port ip task eni
            case "$svc" in api) port=3000 ;; tracking-api) port=3001 ;; carrier) port=4000 ;; esac
            task="$(aws ecs list-tasks --cluster "$CLUSTER" --service-name "$svc" --query 'taskArns[0]' --output text)"
            eni="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" \
                --query "tasks[0].attachments[0].details[?name=='networkInterfaceId'].value | [0]" --output text)"
            ip="$(aws ec2 describe-network-interfaces --network-interface-ids "$eni" \
                --query 'NetworkInterfaces[0].Association.PublicIp' --output text)"
            if curl -s -o /dev/null --max-time 5 "http://$ip:$port/health"; then
                printf '%-13s <task public ip>:%s  ANSWERED (should not)\n' "$svc" "$port"
                fail_line "$svc answers on its own public IP (port $port)"
            else
                printf '%-13s <task public ip>:%s  no answer (timed out), as expected\n' "$svc" "$port"
            fi
        done
    } | evidence 08-internal-blocked.txt cat
    fail_if_any 08-internal-blocked.txt
}

secret() { aws ssm get-parameter --name "$1" --with-decryption --query Parameter.Value --output text; }

cmd_journey() {
    load_outputs
    need node
    # The run's time window starts here: level 4 looks only at telemetry since.
    date +%s > "$EVIDENCE/run-since.txt"
    # Passwords go from SSM straight into the environment of journey.mjs; never printed.
    API_URL="http://$OUT_AlbDnsName" \
    ADMIN_EMAIL="${ADMIN_EMAIL:-admin@shiphub.com}" ADMIN_PASSWORD="$(secret /shiphub/prod/demo/admin-password)" \
    SELLER_EMAIL="${SELLER_EMAIL:-noohmesa@email.com}" SELLER_PASSWORD="$(secret /shiphub/prod/demo/seller-password)" \
        evidence 09-journey.txt node "$ROOT/deploy/scripts/journey.mjs" | sed 's#http://[^ ]*elb\.amazonaws\.com#http://<alb>#g'
    sed -n 's/^CORRELATION_ID=//p' "$EVIDENCE/09-journey.txt" | tail -1 > "$EVIDENCE/correlation-id.txt"
    [ -s "$EVIDENCE/correlation-id.txt" ] || die "the journey printed no CORRELATION_ID"
    echo "correlation ID saved to ${EVIDENCE#"$ROOT"/}/correlation-id.txt (next: verify.sh telemetry)"
}

# Level 4. Defaults: the last journey's ID and start time.
cmd_telemetry() {
    need node
    local id since timeout=300 check=all
    id="$(cat "$EVIDENCE/correlation-id.txt" 2>/dev/null || true)"
    since="$(cat "$EVIDENCE/run-since.txt" 2>/dev/null || true)"
    while [ $# -gt 0 ]; do
        case "$1" in
            --correlation-id) id="$2"; shift 2 ;;
            --since) since="$2"; shift 2 ;;
            --timeout) timeout="$2"; shift 2 ;;
            --check) check="$2"; shift 2 ;;
            *) die "unknown option $1" ;;
        esac
    done
    [ -n "$id" ] || die "no correlation ID: run verify.sh journey first, or pass --correlation-id"
    [ -n "$since" ] || since=$(( $(date +%s) - 3600 ))
    evidence 14-telemetry.txt node "$ROOT/deploy/scripts/telemetry-check.mjs" "$check" \
        --correlation-id "$id" --since "$since" --timeout "$timeout"
    fail_if_any 14-telemetry.txt
}

# The same query you paste into CloudWatch > Logs Insights (guide step 23).
insights_query() {
    cat <<EOF
fields @timestamp, @log, service, event, message, @message
| filter correlationId = "$1" or @message like "$1"
| sort @timestamp asc
| limit 500
EOF
}

cmd_logs() {
    local id="${1:-$(cat "$EVIDENCE/correlation-id.txt" 2>/dev/null)}"
    [ -n "$id" ] || die "no correlation ID: run verify.sh journey first, or pass one"
    local start=$(( $(date +%s) - 3 * 3600 )) qid status=Running
    qid="$(aws logs start-query --log-group-names "${LOG_GROUPS[@]}" --start-time "$start" --end-time "$(date +%s)" \
        --query-string "$(insights_query "$id")" --query queryId --output text)"
    while [ "$status" = Running ] || [ "$status" = Scheduled ]; do
        sleep 3
        status="$(aws logs get-query-results --query-id "$qid" --query status --output text)"
    done
    {
        say "Logs Insights query (log groups: ${LOG_GROUPS[*]})"
        insights_query "$id"
        say "Matches, oldest first"
        aws logs get-query-results --query-id "$qid" --output json | node -e '
            const rows = JSON.parse(require("fs").readFileSync(0, "utf8")).results;
            const perGroup = {};
            for (const row of rows) {
                const f = Object.fromEntries(row.map((c) => [c.field, c.value]));
                const group = (f["@log"] ?? "").split(":").pop();
                perGroup[group] = (perGroup[group] ?? 0) + 1;
                const what = f.event ?? f.message ?? (f["@message"] ?? "").slice(0, 120);
                console.log(`${f["@timestamp"]}  ${group.padEnd(24)} ${what}`);
            }
            console.log("\nLines per log group:");
            for (const g of process.argv.slice(1)) console.log(`  ${g.padEnd(24)} ${perGroup[g] ?? 0}${perGroup[g] ? "" : "   <- missing"}`);
        ' "${LOG_GROUPS[@]}"
    } | evidence 10-logs-insights.txt cat
}

# Average (or sum) over the last 30 minutes, 5-minute periods.
metric() {
    local namespace="$1" name="$2" stat="$3"; shift 3
    aws cloudwatch get-metric-statistics --namespace "$namespace" --metric-name "$name" --statistics "$stat" \
        --start-time "$(date -u -d '-30 min' +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        --period 300 --dimensions "$@" --query "Datapoints[].$stat" --output text |
        tr '\t' '\n' | awk 'NF { s += $1; n++ } END { if (n) printf "%.3f", s / n; else printf "no data" }'
}

stack_parameter() {
    aws cloudformation describe-stacks --stack-name "$STACK" \
        --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue | [0]" --output text
}

cmd_metrics() {
    load_outputs
    local webhook tracking
    webhook="$(stack_parameter WebhookQueueName)"; tracking="$(stack_parameter TrackingQueueName)"
    {
        echo "# AWS metric baseline ($(date -u +%Y-%m-%dT%H:%MZ), last 30 min, 5-min periods)"
        echo
        echo "| Service | Namespace | Metric | Statistic | Value |"
        echo "|---|---|---|---|---|"
        for svc in "${SERVICES[@]}"; do
            for m in CPUUtilization MemoryUtilization; do
                echo "| $svc | AWS/ECS | $m (%) | Average | $(metric AWS/ECS "$m" Average Name=ClusterName,Value="$CLUSTER" Name=ServiceName,Value="$svc") |"
            done
        done
        echo "| ALB | AWS/ApplicationELB | RequestCount | Sum per 5 min | $(metric AWS/ApplicationELB RequestCount Sum Name=LoadBalancer,Value="$OUT_AlbFullName") |"
        echo "| ALB | AWS/ApplicationELB | TargetResponseTime (s) | Average | $(metric AWS/ApplicationELB TargetResponseTime Average Name=LoadBalancer,Value="$OUT_AlbFullName") |"
        echo "| ALB | AWS/ApplicationELB | HTTPCode_Target_5XX_Count | Sum per 5 min | $(metric AWS/ApplicationELB HTTPCode_Target_5XX_Count Sum Name=LoadBalancer,Value="$OUT_AlbFullName") |"
        for q in "$webhook" "$tracking"; do
            echo "| $q | AWS/SQS | NumberOfMessagesSent | Sum per 5 min | $(metric AWS/SQS NumberOfMessagesSent Sum Name=QueueName,Value="$q") |"
            echo "| $q | AWS/SQS | ApproximateNumberOfMessagesVisible | Average | $(metric AWS/SQS ApproximateNumberOfMessagesVisible Average Name=QueueName,Value="$q") |"
            echo "| $q | AWS/SQS | ApproximateAgeOfOldestMessage (s) | Average | $(metric AWS/SQS ApproximateAgeOfOldestMessage Average Name=QueueName,Value="$q") |"
        done
        echo
        echo "\"no data\" = AWS published nothing in the window (for example no 5XX at all)."
    } | evidence 11-metrics-baseline.md cat
}

# After teardown.sh: everything that bills per hour must be gone.
cmd_nothing_left() {
    local failed=0
    check() {   # check <what> <count>
        if [ "$2" = "0" ]; then printf 'PASS  %-48s 0\n' "$1"; else printf 'FAIL  %-48s %s\n' "$1" "$2"; failed=1; fi
    }
    count() { "$@" 2>/dev/null || echo "?"; }
    {
        echo "Region $AWS_REGION, $(date -u +%Y-%m-%dT%H:%M:%SZ)"
        local stack
        stack="$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo DELETED)"
        check "CloudFormation stack $STACK ($stack)" "$([ "$stack" = DELETED ] && echo 0 || echo 1)"
        stack="$(aws cloudformation describe-stacks --stack-name "$OBS_STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo DELETED)"
        check "CloudFormation stack $OBS_STACK ($stack)" "$([ "$stack" = DELETED ] && echo 0 || echo 1)"
        check "ECS clusters (ACTIVE)" "$(count aws ecs describe-clusters --clusters "$CLUSTER" --query "length(clusters[?status=='ACTIVE'])" --output text)"
        check "Fargate tasks running" "$(count aws ecs list-tasks --cluster "$CLUSTER" --query 'length(taskArns)' --output text | sed 's/?/0/')"
        check "Load balancers" "$(count aws elbv2 describe-load-balancers --query 'length(LoadBalancers)' --output text)"
        check "RDS DB instances" "$(count aws rds describe-db-instances --query 'length(DBInstances)' --output text)"
        check "NAT gateways (available)" "$(count aws ec2 describe-nat-gateways --filter Name=state,Values=available --query 'length(NatGateways)' --output text)"
        check "Elastic IPs" "$(count aws ec2 describe-addresses --query 'length(Addresses)' --output text)"
        check "Network interfaces with a public IPv4" "$(count aws ec2 describe-network-interfaces --query 'length(NetworkInterfaces[?Association.PublicIp])' --output text)"
        check "ECR repositories shiphub-*" "$(count aws ecr describe-repositories --query "length(repositories[?starts_with(repositoryName, 'shiphub')])" --output text)"
        check "Cloud Map namespace shiphub.local" "$(count aws servicediscovery list-namespaces --query "length(Namespaces[?Name=='shiphub.local'])" --output text)"
        check "Lambda functions shiphub-*" "$(count aws lambda list-functions --query "length(Functions[?starts_with(FunctionName, 'shiphub')])" --output text)"
        check "EventBridge rules shiphub-*" "$(count aws events list-rules --name-prefix shiphub --query 'length(Rules)' --output text)"
        check "SSM parameters under /shiphub/prod" "$(count aws ssm get-parameters-by-path --path /shiphub/prod --recursive --query 'length(Parameters)' --output text)"
        echo
        echo "Not billed per hour and kept on purpose: the SQS queues and S3 bucket from before Day 41."
    } | evidence 13-teardown.txt cat
    [ "$failed" -eq 0 ] || die "something is left (see FAIL lines)"
}

# Day 41 review: the stack lived 34 h 24 min across three sessions. The
# environment is torn down the same day; this makes the limit a failing check.
cmd_age() {
    local created now hours
    created="$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].CreationTime' --output text 2>/dev/null)" \
        || { echo "stack $STACK does not exist: nothing billing per hour from it"; return 0; }
    now="$(date -u +%s)"
    hours=$(( (now - $(date -u -d "$created" +%s)) / 3600 ))
    echo "stack $STACK created $created, ${hours} h ago (limit ${MAX_HOURS:-8} h)"
    [ "$hours" -lt "${MAX_HOURS:-8}" ] || die "stack $STACK is ${hours} h old: run deploy/scripts/teardown.sh today"
}

# Levels 1-4 in order. The first failure stops the run: later levels mean
# nothing without it (no journey without healthy services, no telemetry
# without a journey).
cmd_all() {
    local summary="$EVIDENCE/15-post-deploy.txt" level name rc
    echo "post-deploy verification of commit ${GIT_SHA:0:12}, $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee "$summary"
    for step in "1:services" "2:targets" "2:ready" "2:internal" "3:journey" "4:telemetry"; do
        level="${step%%:*}"; name="${step#*:}"
        TIMED_NO_FAIL=1 timed "verify.sh $name" "cmd_$name" > >(tee "$EVIDENCE/.step.log") 2>&1
        rc="$TIMED_RC"
        sleep 1
        if [ "$rc" -ne 0 ]; then
            local why
            # The step's own reason: its ERROR line, else the first FAIL line
            # it printed (the journey exits 1 after "FAIL: <first missing step>").
            why="$(grep -m1 -E '^(ERROR: |FAIL:? +)' "$EVIDENCE/.step.log" | sed -E 's/^(ERROR: |FAIL:? +)//' || true)"
            printf 'FAIL  level %s  %-10s %s\n' "$level" "$name" "${why:-exit $rc}" | tee -a "$summary"
            echo "Stopped at the first failure: levels after $level were not checked." | tee -a "$summary"
            rm -f "$EVIDENCE/.step.log"
            exit 1
        fi
        printf 'PASS  level %s  %s\n' "$level" "$name" | tee -a "$summary"
    done
    rm -f "$EVIDENCE/.step.log"
    echo "All levels passed (1 deploy status, 2 health, 3 critical journey, 4 telemetry)." | tee -a "$summary"
}

main() {
    local cmd="${1:-}"; shift || true
    case "$cmd" in
        services|targets|ready|internal|journey|telemetry|logs|metrics|age|nothing-left|all) ;;
        *) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 2 ;;
    esac
    start_masking
    if [ "$cmd" = all ]; then
        cmd_all
    else
        timed "verify.sh $cmd" "cmd_${cmd//-/_}" "$@"
    fi
}

main "$@"
