#!/usr/bin/env bash
# Is the public site up? Loads the map and the API's /health through Caddy, as a visitor
# would, so it also catches an expired certificate. systemd runs it every 5 minutes
# (systemd/transit-site-check.timer); setup is in api/README.md, "Get an email if it's down".
#
#   bash proxy/site_check.sh [BASE_URL]     exit status 0 if it's up
#
# Reads from the repo's .env:
#   SITE_ADDRESS   as for Caddy; without it, http://127.0.0.1
#   HC_SITE        optional Healthchecks ping URL: success, or /fail after the last try
#
# If the whole VM is down no ping is sent at all, and Healthchecks alerts on that too.

set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TRIES="${TRIES:-3}"          # a container restarting during a deploy isn't an outage
WAIT_S="${WAIT_S:-20}"

env_value() {  # the last KEY=value line in .env, without surrounding quotes
    [[ -f "$REPO/.env" ]] || return 0
    grep -E "^$1=" "$REPO/.env" | tail -n 1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//'
}

HC="${HC_SITE:-$(env_value HC_SITE)}"
BASE="${1:-}"
if [[ -z "$BASE" ]]; then
    address="$(env_value SITE_ADDRESS)"
    case "$address" in
        "" | :*) BASE="http://127.0.0.1" ;;
        *) BASE="https://$address" ;;
    esac
fi

check() {
    local body
    body="$(curl -fsS -m 20 "$BASE/")" || { echo "the map didn't load"; return 1; }
    [[ "$body" == *'id="root"'* ]] || { echo "/ isn't the map"; return 1; }
    # "degraded" comes with a 200: no rollups, or the database is unreachable.
    body="$(curl -fsS -m 20 "$BASE/api/health")" || { echo "the API didn't answer"; return 1; }
    grep -q '^{"status":"ok"' <<<"$body" || { echo "the API isn't ok: $body"; return 1; }
}

status=1
for ((try = 1; try <= TRIES; try++)); do
    if check; then status=0; break; fi
    (( try < TRIES )) && sleep "$WAIT_S"
done

if (( status == 0 )); then echo "$BASE is up"; else echo "$BASE is DOWN after $TRIES tries"; fi
if [[ -n "$HC" ]]; then  # .../0 is success, .../1 a failure
    curl -fsS -m 10 --retry 3 -o /dev/null "$HC/$status" || echo "couldn't ping Healthchecks"
fi
exit "$status"
