#!/usr/bin/env bash
# Ожидание сборки v0.5.1 в GitHub Actions (тег -> GHCR ghcr.io/proshik/pochitushki:0.5.1).
set -u
REPO="proshik/pochitushki"
done=0
for i in $(seq 1 24); do
  curl -sS -m 20 -o /tmp/ghruns.json -w "%{http_code}" "https://api.github.com/repos/$REPO/actions/runs?event=push&ref=v0.5.1&per_page=3" >/dev/null 2>&1
  status=$(jq -r '.workflow_runs[0].status // "none"' /tmp/ghruns.json 2>/dev/null)
  conclusion=$(jq -r '.workflow_runs[0].conclusion // "none"' /tmp/ghruns.json 2>/dev/null)
  n=$(jq -r '.workflow_runs[0].run_number // 0' /tmp/ghruns.json 2>/dev/null)
  echo "poll $i: status=$status conclusion=$conclusion run=$n"
  if [ "$conclusion" = "success" ]; then echo "BUILD SUCCESS (run $n)"; done=1; break; fi
  if [ "$conclusion" = "failure" ] || [ "$conclusion" = "cancelled" ]; then echo "BUILD FAILED/CANCELLED (run $n)"; done=0; break; fi
  sleep 20
done
if [ "$done" = "1" ]; then exit 0; else exit 1; fi