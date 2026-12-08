#!/usr/bin/env bash
# Ожидание сборки тега в GitHub Actions: ./wait-ci.sh v0.5.4
set -u
TAG="${1:?usage: wait-ci.sh <tag>}"
REPO="proshik/pochitushki"
for i in $(seq 1 30); do
  curl -sS -m 20 -o /tmp/ghruns.json "https://api.github.com/repos/$REPO/actions/runs?event=push&ref=$TAG&per_page=3" 2>/dev/null
  status=$(jq -r '.workflow_runs[0].status // "none"' /tmp/ghruns.json 2>/dev/null)
  conclusion=$(jq -r '.workflow_runs[0].conclusion // "none"' /tmp/ghruns.json 2>/dev/null)
  n=$(jq -r '.workflow_runs[0].run_number // 0' /tmp/ghruns.json 2>/dev/null)
  echo "poll $i: status=$status conclusion=$conclusion run=$n"
  [ "$conclusion" = "success" ] && { echo "BUILD SUCCESS (run $n)"; exit 0; }
  [ "$conclusion" = "failure" ] || [ "$conclusion" = "cancelled" ] && { echo "BUILD FAILED ($n)"; exit 1; }
  sleep 20
done
echo TIMEOUT; exit 2
