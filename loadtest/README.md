# Load tests (Day 43)

Two k6 tests, each passing or failing on its own thresholds. Targets and the
busiest expected traffic are in [targets.md](targets.md).

| Test | What it sends |
|---|---|
| [rates.js](rates.js) | logged-in sellers asking for rates on their own pending items, from pickup pincodes the carriers serve |
| [webhook.js](webhook.js) | Mock Express tracking scans for real shipments, signed like `shiphub-carrier` signs them |

Profiles (`PROFILE`): `smoke`, `load`, `stress`, `spike`, all open model
(requests arrive at a set rate). At most 30 virtual users. Only ShipHub's own
mock carriers are behind the api: never point these at a real carrier.

## Secrets

Read from the environment only, never written in the code or printed:

- `SELLER_PASSWORD`: the demo sellers' password;
- `MOCK_EXPRESS_WEBHOOK_SECRET`: the Mock Express webhook secret (webhook test).

In AWS, both come from SSM through the task definition's `secrets`.

## Against the local stack (laptop)

Every number from here is a laptop number: the summary says `from laptop`.

```sh
K6=grafana/k6:2.4.0@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e
export SELLER_PASSWORD=...                                     # the local seed password
export MOCK_EXPRESS_WEBHOOK_SECRET="$(cat secrets/mock_express_webhook_secret)"
docker run --rm --network host -v $PWD/loadtest:/loadtest:ro -w /loadtest \
  -e API_URL=http://localhost:3000 -e PROFILE=smoke -e SELLER_PASSWORD -e MOCK_EXPRESS_WEBHOOK_SECRET \
  $K6 run --quiet rates.js        # or webhook.js
```

`-e NAME` without a value passes the variable from your shell, so the secret
is not on the command line either.

## From inside AWS (same region)

`deploy/scripts/loadtest.sh` runs k6 as a one-off Fargate task in the
ShipHub cluster. The task calls the public ALB, as sellers and carriers do,
and stops by itself.

```sh
./deploy/scripts/loadtest.sh build                      # image shiphub-loadtest:<commit>, task definition
./deploy/scripts/loadtest.sh run rates load before      # evidence: k6-rates-load-before.txt + saturation-rates-load-before.txt
RUNNERS=2 ./deploy/scripts/loadtest.sh run webhook stress after
```

`RUNNERS=n` splits the profile over n tasks, each with its own public IP and a
1/n share of the rate. The api limits webhooks per source IP, so a single
runner can never send more than 5 a second.

After each run, `deploy/scripts/saturation.mjs` records the busiest minute
(the most ALB requests) and, for that minute:
- the ALB's p95 and p99 latency and its error counts;
- CPU and memory of every service;
- the database's CPU, connections, free memory, read and write latency and
  CPU credits;
- each queue's depth and the age of its oldest message.

## Failures

- **rates:** a GraphQL error, or no carrier quoted at all.
- **webhook:** any answer other than 202.

A pincode no carrier serves is a correct "no rates" answer, not a failure:
`rates.js` leaves such items out in setup and says which pincodes it skipped.
