#!/usr/bin/env bash
# Day 41 teardown, same day (guide step 26). In this order, because each
# step frees what the next one deletes:
#   1. the 6 services: scaled to 0 and deleted (they hold task ENIs in the
#      security groups and Cloud Map instances)
#   2. any task still running (migrations, probes)
#   3. the task definitions: deregistered (not billed, just tidy)
#   4. the observability stack (alarms, healthy-task Lambda, dashboard): it
#      imports the main stack's exports, so it goes first (Day 44)
#   5. the stack: ALB, RDS (no final snapshot), ECR with its images, log
#      groups, roles, Cloud Map, VPC, its String parameters
#   6. the SecureString parameters you created by hand under /shiphub/prod
# The stack shiphub-alarms (topic and queue alarms) stays: like the queues it
# watches, it is not billed per hour.
# Then run: verify.sh nothing-left
#
#   teardown.sh          asks before deleting
#   teardown.sh --yes    no question (for the runbook timing)

source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

confirm() {
    [ "${1:-}" = "--yes" ] && return 0
    # A whole line: the account-ID mask prints complete lines only, so a
    # prompt without a newline stayed invisible and teardown looked hung.
    printf 'This deletes the ShipHub environment in %s (stack %s, cluster %s) and its data.\nType delete and press Enter to go on:\n' "$AWS_REGION" "$STACK" "$CLUSTER"
    local answer; read -r answer
    [ "$answer" = delete ] || die "nothing deleted"
}

delete_services() {
    say "1. Services"
    local active=()
    for svc in "${SERVICES[@]}"; do
        local status
        status="$(aws ecs describe-services --cluster "$CLUSTER" --services "$svc" --query 'services[0].status' --output text 2>/dev/null || echo NONE)"
        if [ "$status" = ACTIVE ]; then
            aws ecs update-service --cluster "$CLUSTER" --service "$svc" --desired-count 0 --query 'service.serviceName' --output text >/dev/null
            aws ecs delete-service --cluster "$CLUSTER" --service "$svc" --force --query 'service.[serviceName,status]' --output text
            active+=("$svc")
        else
            echo "$svc: not active ($status)"
        fi
    done
    if [ "${#active[@]}" -gt 0 ]; then
        wait_for 3 ecs wait services-inactive --cluster "$CLUSTER" --services "${active[@]}" || die "services still draining after 30 min"
        echo "all deleted"
    fi
}

stop_tasks() {
    say "2. Tasks still running"
    local tasks
    tasks="$(aws ecs list-tasks --cluster "$CLUSTER" --query 'taskArns' --output text 2>/dev/null || true)"
    if [ -z "$tasks" ] || [ "$tasks" = None ]; then echo "none"; return; fi
    for t in $tasks; do aws ecs stop-task --cluster "$CLUSTER" --task "$t" --reason teardown --query 'task.lastStatus' --output text; done
    wait_for 2 ecs wait tasks-stopped --cluster "$CLUSTER" --tasks $tasks || die "tasks did not stop"
}

deregister() {
    say "3. Task definitions"
    local arns
    arns="$(aws ecs list-task-definitions --family-prefix shiphub- --status ACTIVE --query 'taskDefinitionArns' --output text)"
    for arn in $arns; do aws ecs deregister-task-definition --task-definition "$arn" --query 'taskDefinition.[family,revision]' --output text; done
    [ -n "$arns" ] || echo "none"
}

# delete_stack <step> <stack> <note>
delete_stack() {
    local step="$1" stack="$2" note="$3"
    say "$step. Stack $stack ($note)"
    if ! aws cloudformation describe-stacks --stack-name "$stack" >/dev/null 2>&1; then echo "already gone"; return; fi
    aws cloudformation delete-stack --stack-name "$stack"
    if ! wait_for 3 cloudformation wait stack-delete-complete --stack-name "$stack"; then
        echo "The stack did not delete. First failure (CloudFormation > $stack > Events):"
        aws cloudformation describe-stack-events --stack-name "$stack" \
            --query "StackEvents[?ResourceStatus=='DELETE_FAILED'] | [0].[LogicalResourceId, ResourceStatusReason]" --output text
        die "fix the resource above, then run teardown.sh again"
    fi
    echo "deleted"
}

delete_parameters() {
    say "6. SSM parameters under /shiphub/prod"
    local names
    mapfile -t names < <(aws ssm get-parameters-by-path --path /shiphub/prod --recursive --query 'Parameters[].Name' --output text | tr '\t' '\n' | sed '/^$/d')
    if [ "${#names[@]}" -eq 0 ]; then echo "none"; return; fi
    for ((i = 0; i < ${#names[@]}; i += 10)); do
        aws ssm delete-parameters --names "${names[@]:i:10}" --query 'length(DeletedParameters)' --output text | sed 's/$/ deleted/'
    done
}

teardown() {
    delete_services
    stop_tasks
    deregister
    delete_stack 4 "$OBS_STACK" "alarms, healthy-task Lambda, dashboard: about 1 min"
    delete_stack 5 "$STACK" "RDS takes about 5-10 min"
    delete_parameters
    say "Done. Prove it: deploy/scripts/verify.sh nothing-left"
}

start_masking
confirm "${1:-}"
timed "teardown.sh" teardown
