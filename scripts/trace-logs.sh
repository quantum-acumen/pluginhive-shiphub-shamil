#!/usr/bin/env bash
# Follow one request across every ShipHub service by its correlation ID.
#
#   scripts/trace-logs.sh <correlation-id> [--since 30m]
#
# Reads the JSON logs of the order and tracking services (API and workers),
# keeps the lines with that correlationId and prints them in time order.
set -euo pipefail

if [[ $# -lt 1 ]]; then
    echo "usage: $0 <correlation-id> [--since 30m]" >&2
    exit 1
fi

id="$1"; shift
since="1h"
if [[ "${1:-}" == "--since" ]]; then since="${2:?--since needs a value}"; fi

services=(api shiphub-worker tracking-api tracking-worker)

docker compose logs --no-color --no-log-prefix --since "$since" "${services[@]}" 2>/dev/null \
    | CORRELATION_ID="$id" node "$(dirname "$0")/trace-logs.mjs"
