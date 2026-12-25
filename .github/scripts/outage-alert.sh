#!/usr/bin/env bash
# Tells cheki.et when a major bank goes down or comes back, and cheki.et sends
# it to the maintainers on Telegram (docs/status.md, "Alerts").
#
#   outage-alert.sh <status.json> <status-history.json>
#
# One message when a bank fails its second run in a row, one when it answers
# again. After a first failure ("degraded", maybe a blip) a second check is
# started RECHECK_WAIT seconds later instead of waiting for GitHub's next
# scheduled run, which can be hours away.
set -euo pipefail

STATUS="$1"
HISTORY="$2"
URL="https://cheki.et/api/status/alert"
# Same ids as WATCHED_BANKS in src/lib/status/alert.ts.
WATCHED='["cbe","telebirr","mpesa","cbebirr","boa","awash","dashen"]'

body="$(jq -c --argjson ids "$WATCHED" --argjson test "${TEST_ALERT:-false}" --slurpfile h "$HISTORY" '
  .banks as $banks
  | [$ids[] as $id | $banks[] | select(.id == $id)] as $rows
  | {
      down: [$rows[] | select(.status == "down" and .consecutiveFailures == 2)
        | {id, code: (.errorCode // "UNKNOWN")}],
      # Back: this run is good and the two before it failed, so it had been reported.
      back: [$rows[] | select(.status == "live") | .id as $id
        | ([$h[0].runs[].r[$id] | select(. != null)] | .[-3:]) as $c
        | select(($c | length) == 3 and $c[2] == "o" and $c[0] != "o" and $c[1] != "o") | $id],
      test: $test
    }' "$STATUS")"

if jq -e '.test or (.down + .back | length > 0)' <<< "$body" > /dev/null; then
  echo "Sending: $body"
  jwt="$(curl -fsS --retry 3 -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
    "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=$URL" | jq -r .value)"
  echo "::add-mask::$jwt"
  curl -fsS --retry 4 --retry-delay 5 --retry-all-errors --max-time 40 -X POST "$URL" \
    -H "Authorization: Bearer $jwt" -H "Content-Type: application/json" -d "$body"
  echo
else
  echo "No major bank went down or came back."
fi

if jq -e --argjson ids "$WATCHED" 'any(.banks[]; .status == "degraded" and (.id as $i | $ids | index($i)))' "$STATUS" > /dev/null; then
  echo "A major bank failed once. Checking again in ${RECHECK_WAIT:-600} seconds."
  sleep "${RECHECK_WAIT:-600}"
  gh workflow run endpoint-health.yml --ref main
fi
