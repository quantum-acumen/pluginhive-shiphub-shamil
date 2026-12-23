# Day 41: deliberate failure (wrong SSM parameter name)

Raw output: [`12-break.txt`](12-break.txt). Screenshot: `12-break.png`.

## What I broke

`deploy.sh break-ssm` registered a new api revision, `shiphub-api:2`, whose
`JWT_SECRET` reads `/shiphub/prod/api/jwt-secret-TYPO` instead of
`/shiphub/prod/api/jwt-secret`. That parameter does not exist. It then rolled the
api service onto that revision. Everything else (image, roles, network) was unchanged.

## The exact message

Task stop code `TaskFailedToStart`, stopped reason:

```
ResourceInitializationError: unable to pull secrets or registry auth: execution resource
retrieval failed: unable to retrieve secrets from ssm: service call has been retried 1 time(s):
invalid ssm parameters: /shiphub/prod/api/jwt-secret-TYPO
```

## Where I found it

- **ECS → Clusters → shiphub → Services → api → Tasks** → filter **Stopped** →
  a task of `shiphub-api:2` → **Stopped reason** (message above).
- **ECS → Clusters → shiphub → Services → api → Deployments and events**: the
  service event `was unable to place a task. Reason: ResourceInitializationError ...`
  after each attempt, then `deployment failed: tasks failed to start` and
  `rolling back to deployment ecs-svc/0302328320745669604`.
- The container never started, so there is **nothing in CloudWatch Logs**
  (`/shiphub/api`). The answer is only in ECS (the task's stopped reason and the
  service events), which is the point of this exercise.

## Why it happened

Before ECS creates the container, the agent uses the task **execution role**
(`shiphub-ecs-execution`) to fetch every `secrets[].valueFrom` from SSM
Parameter Store. SSM answered that `/shiphub/prod/api/jwt-secret-TYPO` is an
invalid (non-existent) parameter, so ECS could not build the container's
environment and stopped the task during initialisation. The role's permissions
were fine (`/shiphub/prod/*`); the name was wrong.

## What ECS did on its own

- Tried to start the new revision **4 times**. Each attempt failed with the message above.
- The **deployment circuit breaker** (`enable: true, rollback: true` in
  `deploy/services/api.json`) marked the deployment `FAILED` and **rolled back to
  `shiphub-api:1`** without anyone stepping in.
- **No downtime.** With `minimumHealthyPercent: 100` the old `shiphub-api:1`
  task kept serving behind the ALB the whole time. `/health` through the ALB
  answered `200` right after the rollback.

## The fix

```sh
./deploy/scripts/deploy.sh fix-ssm
```

Puts the service on the last good revision (`shiphub-api:1`, rollout
`COMPLETED`) and deregisters the broken `shiphub-api:2` (now `INACTIVE`), so it
cannot be deployed again by mistake. In a real incident the fix is the same in
the task definition: correct the `valueFrom` name, or create the missing
parameter, then deploy a new revision.

## How long it took

| | Time (UTC, 2026-12-22/23) | Duration |
|---|---|---|
| Rollout of `shiphub-api:2` started | 10:41:30 | |
| First failed task, message in the service events | ≈ 10:42 | **≈ 1 min to detect** |
| Circuit breaker: deployment `FAILED`, rollback to `shiphub-api:1` | ≈ 10:52 | **≈ 11 min (662 s) to recover on its own** |
| `fix-ssm`: broken revision deregistered | 01:43:51 (next day) | 27 s |

The service was back on the good revision after about 11 minutes with no action from me.
`fix-ssm` was run later, after the screenshots. It only tidies up: it doesn't restore the service.

## What I take from it

- A wrong SSM name **cannot reach production traffic**. The task never starts,
  and the circuit breaker rolls back. The cost is a slow failed deploy (about 11 min),
  not an outage.
- When a task stops before its container starts, look at **ECS's Stopped reason**, not at CloudWatch Logs.
- `npm run deploy:check` checks that every `valueFrom` is one of the 16 names
  in `deploy/settings.md`, so this typo would fail CI before reaching AWS.
  `break-ssm` deliberately skips that check to show what AWS does.
