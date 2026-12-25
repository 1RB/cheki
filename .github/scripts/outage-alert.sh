#!/usr/bin/env bash
# Alerts the owner when a major bank stops answering (docs/status.md, "Alerts").
#
#   outage-alert.sh <status.json>
#
# Per watched bank: "down" opens one issue, assigned to the owner (GitHub then
# emails and notifies them); "live" closes it. "degraded" is one failed run, which may
# be a blip: a second check is started after RECHECK_WAIT seconds instead of
# waiting for GitHub's next scheduled run, which can be 3 to 9 hours away.
#
# Everything read from the file is checked against a fixed pattern before use;
# bank names and wording come from this script, never from a bank's answer.
set -euo pipefail

STATUS_FILE="$1"
RECHECK_WAIT="${RECHECK_WAIT:-600}"
LABEL="outage"
OWNER="${GITHUB_REPOSITORY%%/*}"

# Row id in status.json | name. Telebirr and M-Pesa are only checked when the
# Addis runner is on; "not-checked" never alerts.
WATCHED="cbe|CBE
telebirr|Telebirr
mpesa|M-Pesa
cbebirr|CBE Birr
boa|Bank of Abyssinia
awash|Awash Bank
dashen|Dashen Bank"

field() { jq -r --arg id "$1" --arg f "$2" '[.banks[] | select(.id == $id)][0][$f] // ""' "$STATUS_FILE"; }

open_issues="$(gh issue list --label "$LABEL" --state open --limit 100 --json number,title)"
recheck=""

while IFS='|' read -r id name; do
  status="$(field "$id" status)"
  title="$name is down: cheki cannot check its receipts"
  number="$(jq -r --arg t "$title" '[.[] | select(.title == $t)][0].number // ""' <<< "$open_issues")"

  case "$status" in
    down)
      if [ -n "$number" ]; then echo "$id: down, already reported in #$number"; continue; fi
      code="$(field "$id" errorCode)"
      [[ "$code" =~ ^[A-Z0-9_]{1,40}$ ]] || code="unknown"
      case "$code" in
        HTTP_*|SHAPE_CHANGED) hint="The bank answers, but not the way cheki expects. It may have changed or moved its receipt address: open a real receipt link and see what the bank's own page asks for." ;;
        *) hint="cheki cannot connect to the bank. This is usually the bank's side and passes by itself." ;;
      esac
      gh label create "$LABEL" --color B60205 --description "A major bank is not answering (opened and closed by the health check)" --force
      gh issue create --title "$title" --label "$LABEL" --assignee "$OWNER" --body "The health check failed twice in a row for $name (\`$code\`).

$hint

Status: https://cheki.et/status

This issue closes by itself when $name answers again."
      echo "$id: down, issue opened"
      ;;
    live)
      if [ -n "$number" ]; then
        gh issue close "$number" --comment "$name answers again."
        echo "$id: back, closed #$number"
      fi
      ;;
    degraded)
      echo "$id: one failed run, checking again soon"
      recheck="yes"
      ;;
  esac
done <<< "$WATCHED"

if [ -n "$recheck" ]; then
  sleep "$RECHECK_WAIT"
  gh workflow run endpoint-health.yml --ref main
fi
