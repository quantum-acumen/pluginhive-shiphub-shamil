#!/usr/bin/env bash
# Day 43 load tests from inside AWS: k6 runs as a one-off Fargate task in the
# same region as ShipHub and calls the public ALB, as sellers and carriers do.
# Nothing is scaled: each run starts tasks that stop by themselves.
#
#   loadtest.sh build                           build and push shiphub-loadtest, register the task definition
#   loadtest.sh run <rates|webhook> <profile> [label]
#                                               profile: smoke | load | stress | spike
#                                               label: before | after | ... (part of the evidence file name)
#   RUNNERS=2 loadtest.sh run webhook stress    split the traffic over 2 tasks (2 public IPs),
#                                               each sending half (RATE_SCALE=0.5)
#   After each run: the saturation of every part in the busiest minute
#   (deploy/scripts/saturation.mjs) goes to $EVIDENCE/saturation-<test>-<profile>-<label>.txt
#
# Passwords and the webhook secret reach k6 as ECS secrets from SSM: they are
# never in this repository, in the task definition, or in the output.
# Evidence: $EVIDENCE/k6-<test>-<profile>-<label>[-<n>].txt, account ID masked.

# shellcheck disable=SC2154  # OUT_* stack outputs are set by load_outputs (lib.sh)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

FAMILY=shiphub-loadtest
REPO=shiphub-loadtest
TASK_DEF="$ROOT/loadtest/task-definition.json"
# The image is named after the last commit that changed loadtest/, not HEAD:
# a fix elsewhere (the api) then runs against the very same test image, so
# "before" and "after" are provably the same test.
TEST_SHA="$(git -C "$ROOT" log -1 --format=%H -- loadtest)"

render() {
    node -e '
        const fs = require("fs");
        let text = fs.readFileSync(process.argv[1], "utf8");
        for (const [, name] of text.matchAll(/\$\{(\w+)\}/g)) {
            if (process.env[name] === undefined) { console.error(`no value for \${${name}} in ${process.argv[1]}`); process.exit(1); }
            text = text.replaceAll("${" + name + "}", process.env[name]);
        }
        process.stdout.write(text);
    ' "$1"
}

cmd_build() {
    need docker node git
    if [ -n "$(git -C "$ROOT" status --porcelain -- loadtest)" ] && [ "${ALLOW_DIRTY:-}" != 1 ]; then
        die "loadtest/ has uncommitted changes: commit them, so the image tag names the scripts that ran"
    fi
    load_outputs
    say "ECR login"
    aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
    local ref="$REGISTRY/$REPO:$TEST_SHA"
    say "$REPO:${TEST_SHA:0:12} (last commit that changed loadtest/)"
    if aws ecr describe-images --repository-name "$REPO" --image-ids imageTag="$TEST_SHA" >/dev/null 2>&1; then
        echo "already in ECR, not rebuilding"
    else
        docker buildx build --platform linux/amd64 --provenance=false \
            --label "org.opencontainers.image.revision=$TEST_SHA" -t "$ref" --push "$ROOT/loadtest"
    fi
    say "Register $FAMILY"
    export AWS_ACCOUNT_ID AWS_REGION API_URL="http://$OUT_AlbDnsName" GIT_SHA="$TEST_SHA"
    aws ecs register-task-definition --cli-input-json "$(render "$TASK_DEF")" \
        --query 'taskDefinition.[family,revision]' --output text
}

# Print a task's log lines (the k6 output), oldest first.
task_log() {
    local id="$1" token="" page
    while :; do
        page="$(aws logs get-log-events --log-group-name /shiphub/loadtest --log-stream-name "k6/k6/$id" \
            --start-from-head ${token:+--next-token "$token"} --output json 2>/dev/null)" || return 0
        # Through stdin, not as an argument: a stress run logs one line per
        # 429 and a page then exceeds the argument limit (exit 126, Day 43).
        node -e 'const p = JSON.parse(require("fs").readFileSync(0, "utf8")); for (const e of p.events) console.log(e.message);' <<<"$page"
        local next
        next="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).nextForwardToken)' <<<"$page")"
        [ "$next" = "$token" ] && break
        token="$next"
    done
}

cmd_run() {
    local test="${1:-}" profile="${2:-}" label="${3:-run}" runners="${RUNNERS:-1}"
    case "$test" in rates|webhook) ;; *) die "test must be rates or webhook" ;; esac
    case "$profile" in smoke|load|stress|spike) ;; *) die "profile must be smoke, load, stress or spike" ;; esac
    [ "$runners" -ge 1 ] && [ "$runners" -le 4 ] || die "RUNNERS must be 1 to 4 (etiquette: modest load)"
    load_outputs
    local td scale run_id
    read -r td image < <(aws ecs describe-task-definition --task-definition "$FAMILY" \
        --query 'taskDefinition.[taskDefinitionArn, containerDefinitions[0].image]' --output text 2>/dev/null) \
        || die "$FAMILY is not registered: run loadtest.sh build"
    [ "${image##*:}" = "$TEST_SHA" ] || die "$FAMILY runs ${image##*:}, not ${TEST_SHA:0:12} (loadtest/ changed): run loadtest.sh build"
    scale="$(node -e "console.log(1 / $runners)")"
    run_id="$test-$profile-$label-$(date -u +%H%M%S)"

    say "k6 $test / $profile ($label) from $runners Fargate task(s) in $AWS_REGION against http://$OUT_AlbDnsName"
    local tasks=() i task t0 t1
    t0="$(date +%s)"
    for ((i = 1; i <= runners; i++)); do
        local env
        env="[{\"name\":\"TEST\",\"value\":\"$test\"},{\"name\":\"PROFILE\",\"value\":\"$profile\"},"
        env+="{\"name\":\"RATE_SCALE\",\"value\":\"$scale\"},{\"name\":\"RUN_ID\",\"value\":\"$run_id-$i\"},"
        env+="{\"name\":\"RUNNER\",\"value\":\"Fargate in $AWS_REGION, runner $i of $runners\"}]"
        task="$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$td" \
            --network-configuration "$(network_config)" --started-by "loadtest-$run_id" \
            --overrides "{\"containerOverrides\":[{\"name\":\"k6\",\"environment\":$env}]}" \
            --query 'tasks[0].taskArn' --output text)"
        [ -n "$task" ] && [ "$task" != "None" ] || die "run-task started nothing"
        tasks+=("$task")
        echo "runner $i: task ${task##*/}"
    done
    echo "started $(date -u +%H:%M:%SZ); waiting until every runner stops"
    wait_for 6 ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "${tasks[@]}" || die "a runner is still running after 60 min"
    t1="$(date +%s)"
    echo "stopped $(date -u +%H:%M:%SZ)"

    local rc=0 code file suffix=""
    for ((i = 1; i <= runners; i++)); do
        task="${tasks[$((i - 1))]}"
        # Not $([ ... ] && echo): with one runner that returns 1 and set -e
        # ended the script before the k6 output was saved (Day 43 smoke).
        if [ "$runners" -gt 1 ]; then suffix="-$i"; fi
        file="$EVIDENCE/k6-$test-$profile-$label$suffix.txt"
        code="$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].containers[0].exitCode' --output text)"
        { echo "task ${task##*/}, exit code $code (99 = a threshold failed)"; task_log "${task##*/}"; } | mask > "$file"
        say "runner $i: $(basename "$file") (test image ${TEST_SHA:0:12}, system ${GIT_SHA:0:12})"
        grep -v '^K6_SUMMARY' "$file" | grep -E '^task |^k6 |^  ' || tail -20 "$file"
        [ "$code" = 0 ] || rc=1
    done

    # CloudWatch publishes a minute 1–2 minutes after it ends.
    say "Saturation in the busiest minute (CloudWatch, in 2 minutes)"
    sleep 120
    file="$EVIDENCE/saturation-$test-$profile-$label.txt"
    node "$ROOT/deploy/scripts/saturation.mjs" --from "$t0" --to "$t1" --alb "$OUT_AlbFullName" | mask | tee "$file"
    return "$rc"
}

main() {
    local cmd="${1:-}"; shift || true
    case "$cmd" in
        build|run) ;;
        *) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 2 ;;
    esac
    mkdir -p "$EVIDENCE"
    start_masking
    timed "loadtest.sh $cmd $*" "cmd_$cmd" "$@"
}

main "$@"
