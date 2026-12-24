# shellcheck shell=bash disable=SC2034,SC2154  # variables used by the scripts that source this; OUT_* set by load_outputs
# Shared by deploy.sh, verify.sh and teardown.sh. Source it, do not run it.
#
# Settings (environment, all optional):
#   AWS_REGION   default ap-southeast-2 (decision D1)
#   STACK        CloudFormation stack name, default shiphub
#   CLUSTER      ECS cluster, default shiphub
#   EVIDENCE     where outputs and timings go, default evidence/day-41
#
# Every line these scripts print goes through mask(): the 12-digit account
# ID never reaches the terminal, a log file or the evidence folder.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export AWS_REGION="${AWS_REGION:-ap-southeast-2}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
STACK="${STACK:-shiphub}"
# Day 44: alarms, healthy-task counter and dashboard (infra/observability.yml).
OBS_STACK="${OBS_STACK:-shiphub-observability}"
CLUSTER="${CLUSTER:-shiphub}"
EVIDENCE="${EVIDENCE:-$ROOT/evidence/day-41}"
TIMINGS="$EVIDENCE/timings.log"
SERVICES=(api api-worker tracking-api tracking-worker carrier carrier-worker)
MIGRATIONS=(api-migrate tracking-migrate carrier-migrate)
mkdir -p "$EVIDENCE"

die() { echo "ERROR: $*" >&2; exit 1; }
say() { printf '\n== %s\n' "$*"; }

need() {
    local tool   # local: a plain loop variable would overwrite the caller's
    for tool in "$@"; do command -v "$tool" >/dev/null || die "$tool is not installed"; done
}

# Log in check, then mask the account ID in everything printed from here on.
start_masking() {
    need aws
    AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)" \
        || die "not logged in to AWS: run 'aws configure sso' / 'aws sso login' first"
    export AWS_ACCOUNT_ID
    REGISTRY="$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com"
    exec > >(sed -u "s/$AWS_ACCOUNT_ID/<account>/g") 2>&1
}

# mask < file: for anything saved to the evidence folder.
# -u: line by line, so a long command (break.sh) shows its output as it runs.
mask() { sed -u "s/${AWS_ACCOUNT_ID:-000000000000}/<account>/g"; }

# Save a command's output as evidence (masked) and show it.
evidence() {
    local name="$1"; shift
    "$@" 2>&1 | mask | tee "$EVIDENCE/$name"
    return "${PIPESTATUS[0]}"
}

# Stack outputs as OUT_<Key> variables (OUT_AlbDnsName, OUT_PublicSubnetA, ...).
load_outputs() {
    local status
    status="$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null)" \
        || die "stack $STACK not found: create it first (guide step 13)"
    case "$status" in
        CREATE_COMPLETE|UPDATE_COMPLETE) ;;
        *) die "stack $STACK is $status, not CREATE_COMPLETE (see CloudFormation > $STACK > Events)" ;;
    esac
    while read -r key value; do
        [ -n "$key" ] && printf -v "OUT_$key" '%s' "$value"
    done < <(aws cloudformation describe-stacks --stack-name "$STACK" \
        --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text)
}

# The awsvpc network every task uses: public subnets, tasks security group.
network_config() {
    echo "awsvpcConfiguration={subnets=[$OUT_PublicSubnetA,$OUT_PublicSubnetB],securityGroups=[$OUT_TasksSecurityGroup],assignPublicIp=ENABLED}"
}

# Step timer: `timed <name> <command...>` prints and records start, end, duration.
timed() {
    local name="$1"; shift
    local t0 t1 rc=0
    t0="$(date +%s)"
    echo "[$(date -u +%H:%M:%SZ)] start $name"
    # Not "$@" || rc=$?: bash turns set -e off inside anything called from ||,
    # so a failing AWS command would be ignored. A subshell keeps it on.
    set +e; ( set -e; "$@" ); rc=$?; set -e
    t1="$(date +%s)"
    local status="ok"; [ "$rc" -eq 0 ] || status="FAILED($rc)"
    printf '%s  %-28s %5ss  %s\n' "$(date -u -d "@$t0" +%Y-%m-%dT%H:%M:%SZ)" "$name" "$((t1 - t0))" "$status" >> "$TIMINGS"
    echo "[$(date -u +%H:%M:%SZ)] end   $name: $status after $((t1 - t0))s (recorded in ${TIMINGS#"$ROOT"/})"
    # TIMED_NO_FAIL=1: report through TIMED_RC instead of the return code
    # (set -e is on again here, so a non-zero return would end the caller).
    TIMED_RC="$rc"
    [ "${TIMED_NO_FAIL:-}" = 1 ] && return 0
    return "$rc"
}

# Repeat an AWS waiter (each gives up after about 10 min) at most $1 times.
wait_for() {
    local tries="$1"; shift
    for ((i = 1; i <= tries; i++)); do
        aws "$@" 2>/dev/null && return 0
        echo "  still waiting ($i/$tries)..."
    done
    return 1
}

# Latest registered ARN of a family, refusing one built from another commit.
task_definition_for() {
    local family="shiphub-$1" arn image
    read -r arn image < <(aws ecs describe-task-definition --task-definition "$family" \
        --query 'taskDefinition.[taskDefinitionArn, containerDefinitions[0].image]' --output text 2>/dev/null) \
        || die "$family is not registered: run deploy.sh register"
    [ "${image##*:}" = "$GIT_SHA" ] || die "$family's latest revision runs ${image##*:}, not $GIT_SHA: run deploy.sh register"
    echo "$arn"
}

GIT_SHA="${GIT_SHA:-$(git -C "$ROOT" rev-parse HEAD)}"
export GIT_SHA
