#!/usr/bin/env bash
# Day 41 deployment from your own shell (the same steps as
# .github/workflows/deploy.yml, in the same order). Guide: deploy/DAY-41-GUIDE.md
#
#   deploy.sh preflight  login, Budget, clean tree, stack, every SSM name exists
#   deploy.sh build      build each image once (linux/amd64, tag = commit SHA), push
#   deploy.sh register   offline plan check, then register the task definitions
#   deploy.sh migrate    run the 3 migrations one at a time; stop unless each exits 0
#   deploy.sh services   create (first time) or update the 6 services, wait until stable
#   deploy.sh seed       one-off demo data for the journey (sellers, items, an admin)
#   deploy.sh all        preflight, build, register, migrate, services
#   deploy.sh rollback <service> [revision]
#                        put a service back on its previous task definition
#                        revision (or the one given) and wait until COMPLETED
#   deploy.sh break-ssm  step 25: roll the api onto a revision with a wrong SSM name
#   deploy.sh fix-ssm    put the good revision back and deregister the broken one
#
# Nothing is created here that infra/shiphub.yml owns. Timings go to
# evidence/day-41/timings.log for the runbook; the account ID is masked.

# shellcheck disable=SC2154  # OUT_* stack outputs are set by load_outputs (lib.sh)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# image repository | build context | Dockerfile target ("" = last stage)
IMAGES=(
    "shiphub-api|shiphub-api|prod"
    "shiphub-tracking|shiphub-tracking|runtime"
    "shiphub-tracking-migrate|shiphub-tracking|migrate"
    "shiphub-carrier|shiphub-carrier|"
    "shiphub-otel-collector|deploy/otel|"
)

# Fill ${NAME} placeholders from the environment; fail if one is left.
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

cmd_preflight() {
    need docker node git
    docker buildx version >/dev/null 2>&1 || die "docker buildx is missing (needed for --platform linux/amd64)"
    say "AWS login: account <account>, region $AWS_REGION"
    if [ "$(aws budgets describe-budgets --account-id "$AWS_ACCOUNT_ID" --query 'length(Budgets)' --output text 2>/dev/null || echo 0)" = "0" ]; then
        echo "WARNING: no AWS Budget found. Create it before anything that bills (guide step 10)."
    else
        echo "Budget: present"
    fi

    say "Working tree: images must match commit ${GIT_SHA:0:12}"
    if [ -n "$(git -C "$ROOT" status --porcelain -- shiphub-api shiphub-tracking shiphub-carrier deploy/otel deploy/task-definitions)" ] && [ "${ALLOW_DIRTY:-}" != 1 ]; then
        git -C "$ROOT" status --short -- shiphub-api shiphub-tracking shiphub-carrier deploy/otel deploy/task-definitions
        die "uncommitted changes would be built into an image tagged ${GIT_SHA:0:12}: commit them first"
    fi
    echo "clean"

    say "Stack $STACK"
    load_outputs
    echo "outputs: ALB $OUT_AlbDnsName, RDS $OUT_RdsEndpoint"

    say "SSM parameters used by the task definitions (names only)"
    local names missing=()
    mapfile -t names < <(node -e '
        const fs = require("fs"), dir = process.argv[1], names = new Set();
        for (const f of fs.readdirSync(dir)) for (const c of JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")).containerDefinitions)
            for (const s of c.secrets ?? []) names.add(s.valueFrom);
        console.log([...names].sort().join("\n"));
    ' "$ROOT/deploy/task-definitions")
    for ((i = 0; i < ${#names[@]}; i += 10)); do
        mapfile -t -O "${#missing[@]}" missing < <(aws ssm get-parameters --names "${names[@]:i:10}" \
            --query 'InvalidParameters[]' --output text | tr '\t' '\n' | sed '/^$/d')
    done
    if [ "${#missing[@]}" -gt 0 ]; then
        printf '  missing: %s\n' "${missing[@]}"
        die "${#missing[@]} SSM parameter(s) missing (guide step 12)"
    fi
    echo "all ${#names[@]} exist"
}

cmd_build() {
    need docker
    say "ECR login"
    aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
    for entry in "${IMAGES[@]}"; do
        IFS='|' read -r repo context target <<< "$entry"
        local ref="$REGISTRY/$repo:$GIT_SHA"
        say "$repo:${GIT_SHA:0:12}"
        # Tags are immutable: the same commit is built once and reused.
        if aws ecr describe-images --repository-name "$repo" --image-ids imageTag="$GIT_SHA" >/dev/null 2>&1; then
            echo "already in ECR, not rebuilding"
            continue
        fi
        docker buildx build --platform linux/amd64 --provenance=false ${target:+--target "$target"} \
            --label "org.opencontainers.image.revision=$GIT_SHA" -t "$ref" --push "$ROOT/$context"
    done
    say "Images in ECR"
    for entry in "${IMAGES[@]}"; do
        IFS='|' read -r repo _ _ <<< "$entry"
        aws ecr describe-images --repository-name "$repo" --image-ids imageTag="$GIT_SHA" \
            --query 'imageDetails[0].[repositoryName, imageTags[0], imageDigest, imagePushedAt]' --output text
    done | evidence 03-ecr.txt cat
}

cmd_register() {
    need node
    say "Offline plan check (must pass before anything is registered)"
    (cd "$ROOT" && npm run -s deploy:check) || die "deploy:check failed: nothing registered"
    local tmp; tmp="$(mktemp -d)"   # rendered files contain the account ID: never in the repo
    trap 'rm -rf "$tmp"' RETURN
    say "Register task definitions for ${GIT_SHA:0:12}"
    for f in "$ROOT"/deploy/task-definitions/*.json; do
        local name; name="$(basename "$f" .json)"
        render "$f" > "$tmp/$name.json"
        aws ecs register-task-definition --cli-input-json "file://$tmp/$name.json" \
            --query 'taskDefinition.[family, revision]' --output text
    done
}

# Run one task to completion; print its exit code and stopped reason.
# Returns the container's exit code (255 if it never started).
run_once() {
    local family="$1" td task code reason
    td="$(task_definition_for "$family")"
    task="$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$td" \
        --network-configuration "$(network_config)" --started-by "deploy-${GIT_SHA:0:12}" \
        --query 'tasks[0].taskArn' --output text)"
    [ -n "$task" ] && [ "$task" != "None" ] || die "$family: run-task started nothing"
    echo "$family: task ${task##*/} started, waiting until it stops"
    wait_for 3 ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$task" || die "$family still running after 30 min"
    read -r code reason < <(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" \
        --query 'tasks[0].[containers[0].exitCode, stoppedReason]' --output text)
    echo "$family: exit code $code ($reason)"
    echo "  last log lines (/shiphub/$family):"
    aws logs tail "/shiphub/${2:-$family}" --since 30m --format short 2>/dev/null | tail -n 15 | sed 's/^/    /' || true
    [ "$code" = "None" ] && return 255
    return "$code"
}

cmd_migrate() {
    load_outputs
    : > "$EVIDENCE/04-migrate.txt"
    for m in "${MIGRATIONS[@]}"; do
        say "Migration $m"
        local rc
        set +e; ( set -e; run_once "$m" ) > >(mask | tee -a "$EVIDENCE/04-migrate.txt"); rc=$?; set -e
        sleep 1
        if [ "$rc" -ne 0 ]; then
            die "$m failed (exit $rc): no service was created or updated. Find the reason in the lines above, or in ECS > Clusters > $CLUSTER > Tasks (Stopped)"
        fi
    done
    say "All migrations exited 0"
}

cmd_seed() {
    load_outputs
    say "Demo seed (Day 41 journey data, passwords from SSM)"
    local rc
    set +e; ( set -e; run_once api-demo-seed api-migrate ); rc=$?; set -e
    [ "$rc" -eq 0 ] || die "demo seed exited with $rc: see the log lines above"
}

cmd_services() {
    load_outputs
    export PUBLIC_SUBNET_A="$OUT_PublicSubnetA" PUBLIC_SUBNET_B="$OUT_PublicSubnetB" \
        TASKS_SECURITY_GROUP="$OUT_TasksSecurityGroup" API_TARGET_GROUP_ARN="$OUT_ApiTargetGroupArn" \
        CLOUDMAP_API_ARN="$OUT_CloudMapApiArn" CLOUDMAP_TRACKING_API_ARN="$OUT_CloudMapTrackingApiArn" \
        CLOUDMAP_CARRIER_ARN="$OUT_CloudMapCarrierArn"
    local tmp; tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' RETURN
    declare -A wanted
    say "Create or update the services on ${GIT_SHA:0:12}"
    for svc in "${SERVICES[@]}"; do
        wanted[$svc]="$(task_definition_for "$svc")"
        local status
        status="$(aws ecs describe-services --cluster "$CLUSTER" --services "$svc" --query 'services[0].status' --output text)"
        if [ "$status" = "ACTIVE" ]; then
            aws ecs update-service --cluster "$CLUSTER" --service "$svc" --task-definition "${wanted[$svc]}" \
                --query '[service.serviceName, `updated`]' --output text
        else
            render "$ROOT/deploy/services/$svc.json" > "$tmp/$svc.json"
            aws ecs create-service --cli-input-json "file://$tmp/$svc.json" --task-definition "${wanted[$svc]}" \
                --query '[service.serviceName, `created`]' --output text
        fi
    done

    say "Waiting until all 6 are stable (the circuit breaker rolls back a service whose tasks fail)"
    wait_for 4 ecs wait services-stable --cluster "$CLUSTER" --services "${SERVICES[@]}" \
        || echo "WARNING: not stable after 40 min; checking each service"

    # services-stable only compares running with desired: a new service is
    # "stable" as soon as its first task starts, while its rollout is still
    # IN_PROGRESS. Wait for each rollout to end (COMPLETED or FAILED).
    local failed=0
    for svc in "${SERVICES[@]}"; do
        local td state
        for ((i = 1; i <= 60; i++)); do
            read -r td state < <(aws ecs describe-services --cluster "$CLUSTER" --services "$svc" \
                --query "services[0].deployments[?status=='PRIMARY'] | [0].[taskDefinition, rolloutState]" --output text)
            [ "$state" = "IN_PROGRESS" ] || break
            [ "$i" -eq 1 ] && echo "  $svc: rollout IN_PROGRESS, waiting for COMPLETED..."
            sleep 15
        done
        if [ "$td" = "${wanted[$svc]}" ] && [ "$state" = "COMPLETED" ]; then
            echo "$svc: ${td##*/} COMPLETED"
        else
            echo "$svc: FAILED, primary is ${td##*/} ($state), not ${wanted[$svc]##*/} COMPLETED. See ECS > $svc > Deployments and events"
            failed=1
        fi
    done
    [ "$failed" -eq 0 ] || die "a service did not become healthy"
}

# Step 25: a deliberate, reversible failure. The api's new revision reads a
# parameter that does not exist, so its tasks cannot start; the circuit
# breaker rolls back to the good revision while the old task keeps serving.
TYPO=/shiphub/prod/api/jwt-secret-TYPO
cmd_break_ssm() {
    local good bad since tmp
    good="$(task_definition_for api)"
    tmp="$(mktemp)"   # holds ARNs with the account ID: not in the evidence folder
    say "Breaking the api: new revision reads $TYPO instead of /shiphub/prod/api/jwt-secret"
    bad="$(aws ecs describe-task-definition --task-definition "$good" --query taskDefinition --output json | node -e '
        let td = JSON.parse(require("fs").readFileSync(0, "utf8"));
        for (const k of ["taskDefinitionArn","revision","status","requiresAttributes","compatibilities","registeredAt","registeredBy","deregisteredAt"]) delete td[k];
        td.containerDefinitions[0].secrets.find((s) => s.name === "JWT_SECRET").valueFrom = process.argv[1];
        process.stdout.write(JSON.stringify(td));
    ' "$TYPO" > "$tmp" && aws ecs register-task-definition \
        --cli-input-json "file://$tmp" --query taskDefinition.taskDefinitionArn --output text)"
    rm -f "$tmp"
    echo "good: ${good##*/}   broken: ${bad##*/}"
    since="$(date +%s)"
    aws ecs update-service --cluster "$CLUSTER" --service api --task-definition "$bad" --query 'service.serviceName' --output text >/dev/null

    say "Watching (the circuit breaker needs a few failed tasks, about 5-10 min)"
    local seen="" state="IN_PROGRESS"
    while [ "$state" != "FAILED" ] && [ $(( $(date +%s) - since )) -lt 1200 ]; do
        sleep 20
        state="$(aws ecs describe-services --cluster "$CLUSTER" --services api \
            --query "services[0].deployments[?taskDefinition=='$bad'] | [0].rolloutState" --output text)"
        # Newest service events first; print the ones not shown yet.
        while IFS=$'\t' read -r at msg; do
            [[ "$seen" == *"$at"* ]] && continue
            seen+=" $at"; echo "  [event] $msg"
        done < <(aws ecs describe-services --cluster "$CLUSTER" --services api \
            --query 'services[0].events[:5].[createdAt, message]' --output text | tac)
        echo "  rollout of ${bad##*/}: $state"
    done

    say "Why the tasks stopped (ECS > Clusters > $CLUSTER > Tasks > Stopped > Stopped reason)"
    local tasks
    tasks="$(aws ecs list-tasks --cluster "$CLUSTER" --service-name api --desired-status STOPPED --query 'taskArns' --output text)"
    [ -n "$tasks" ] && [ "$tasks" != "None" ] && aws ecs describe-tasks --cluster "$CLUSTER" --tasks $tasks \
        --query "tasks[?taskDefinitionArn=='$bad'] | [0].[lastStatus, stopCode, stoppedReason]" --output text
    say "Primary deployment now"
    aws ecs describe-services --cluster "$CLUSTER" --services api \
        --query "services[0].deployments[?status=='PRIMARY'] | [0].[taskDefinition, rolloutState, runningCount]" --output text
}

# Day 44: roll one service back to an earlier revision of its task definition
# (the previous one by default), the same way the circuit breaker does: ECS
# starts the old revision, waits for it to be healthy, then stops the new one.
cmd_rollback() {
    local svc="${1:-}" want="${2:-}" current family rev target image state
    [[ " ${SERVICES[*]} " == *" $svc "* ]] || die "usage: deploy.sh rollback <$(IFS='|'; echo "${SERVICES[*]}")> [revision]"
    current="$(aws ecs describe-services --cluster "$CLUSTER" --services "$svc" --query 'services[0].taskDefinition' --output text)"
    [ -n "$current" ] && [ "$current" != None ] || die "service $svc not found"
    family="${current##*/}"; rev="${family##*:}"; family="${family%:*}"
    if [ -n "$want" ]; then
        target="$family:$want"
    else
        # The newest ACTIVE revision older than the current one.
        target="$(aws ecs list-task-definitions --family-prefix "$family" --status ACTIVE --sort DESC \
            --query 'taskDefinitionArns' --output text | tr '\t' '\n' | awk -F: -v r="$rev" '$NF < r { print; exit }')"
        [ -n "$target" ] || die "$family has no ACTIVE revision older than $rev"
        target="${target##*/}"
    fi
    image="$(aws ecs describe-task-definition --task-definition "$target" --query 'taskDefinition.containerDefinitions[0].image' --output text)" \
        || die "$target is not registered"
    say "Rolling $svc back: ${current##*/} -> $target (image ${image##*:})"
    aws ecs update-service --cluster "$CLUSTER" --service "$svc" --task-definition "$target" \
        --query 'service.serviceName' --output text >/dev/null
    for ((i = 1; i <= 80; i++)); do
        state="$(aws ecs describe-services --cluster "$CLUSTER" --services "$svc" \
            --query "services[0].deployments[?status=='PRIMARY'] | [0].rolloutState" --output text)"
        [ "$state" = IN_PROGRESS ] || break
        sleep 15
    done
    [ "$state" = COMPLETED ] || die "$svc rollout to $target ended $state (see ECS > $svc > Deployments and events)"
    echo "$svc: $target COMPLETED"
    echo "Verify that commit: GIT_SHA=${image##*:} ./deploy/scripts/verify.sh all"
    echo "Roll forward again: ./deploy/scripts/deploy.sh rollback $svc $rev"
}

cmd_fix_ssm() {
    say "Fixing the api: back to the last revision that reads the right parameter"
    local good="" arn refs
    for arn in $(aws ecs list-task-definitions --family-prefix shiphub-api --sort DESC --query 'taskDefinitionArns' --output text); do
        [[ "$arn" == */shiphub-api:* ]] || continue
        refs="$(aws ecs describe-task-definition --task-definition "$arn" --query 'taskDefinition.containerDefinitions[0].secrets[].valueFrom' --output text)"
        if [[ "$refs" == *-TYPO* ]]; then
            aws ecs deregister-task-definition --task-definition "$arn" --query 'taskDefinition.[family,revision,status]' --output text
        elif [ -z "$good" ]; then
            good="$arn"
        fi
    done
    [ -n "$good" ] || die "no good shiphub-api revision found: run deploy.sh register"
    aws ecs update-service --cluster "$CLUSTER" --service api --task-definition "$good" --query 'service.serviceName' --output text >/dev/null
    wait_for 3 ecs wait services-stable --cluster "$CLUSTER" --services api || die "api not stable after 30 min"
    aws ecs describe-services --cluster "$CLUSTER" --services api \
        --query "services[0].deployments[?status=='PRIMARY'] | [0].[taskDefinition, rolloutState, runningCount]" --output text
}

main() {
    local cmd="${1:-}"
    case "$cmd" in
        preflight|build|register|migrate|services|seed|rollback|break-ssm|fix-ssm) ;;
        all) ;;
        *) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 2 ;;
    esac
    start_masking
    if [ "$cmd" = all ]; then
        for step in preflight build register migrate services; do timed "deploy.sh $step" "cmd_$step"; done
    else
        shift
        timed "deploy.sh $cmd${*:+ $*}" "cmd_${cmd//-/_}" "$@"
    fi
}

main "$@"
