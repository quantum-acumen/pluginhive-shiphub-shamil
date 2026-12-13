# Iteration 7 evidence

Raw output from the live runs on 2026-12-13, on the e2e stack (`npm run test:stack`)
with real SQS queues. Write-up: [../iteration-7-debugging.md](../iteration-7-debugging.md).

| File | What it is |
| :--- | :--- |
| `cross-service.txt` | `E2E_REQUIRE_CROSS_SERVICE=1 npm run test:cross-service` on a fresh stack: 4/4 pass |
| `cross-service-rerun.txt` | Same test on a stack where earlier runs had used items: 4/4 pass |
| `api-health.json` | `curl localhost:3000/health` |
| `tracking-health.json` | `docker compose -p shiphub_e2e exec tracking-api wget -qO- http://127.0.0.1:3001/health` |
| `debug-session.txt` | Debugging session: tracking-worker stopped, label bought, `/health`, history source, queue depth, correlation-ID log search, recovery |
