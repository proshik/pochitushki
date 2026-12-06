#!/usr/bin/env bash
# Деплой pochitushki в Krill (AMS, app id 1, side/prod) по тегу образа GHCR.
# Тег НЕ latest — закреплённый (v0.5.1 → 0.5.1). Использует bearer-токен из
# ~/.config/deploy-prod/krill-ams-api-token (файл 600; в лог/argv не печатается).
set -u
TAG="${1:-0.5.1}"
APP=1
KRILL="https://krill.proshik.com"
TOKEN_FILE="$HOME/.config/deploy-prod/krill-ams-api-token"

if [ ! -r "$TOKEN_FILE" ]; then echo "token file missing: $TOKEN_FILE" >&2; exit 3; fi
TOKEN=$(cat "$TOKEN_FILE")

echo "== Krill: deploy app $APP tag=$TAG =="
DEPLOY_JSON=$(curl -sS -m 30 -X POST "$KRILL/api/v1/apps/$APP/deploy" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"tag\":\"$TAG\"}")
echo "$DEPLOY_JSON" | jq -r '.id // "no id in: \(.)"' >/tmp/deploy-id.txt 2>/dev/null || echo "$DEPLOY_JSON"
if ! echo "$DEPLOY_JSON" | jq -e . >/dev/null 2>&1; then echo "non-json response:"; echo "$DEPLOY_JSON"; exit 4; fi

DEPID=$(echo "$DEPLOY_JSON" | jq -r '.id // empty')
if [ -z "$DEPID" ]; then echo "no deployment id returned:"; echo "$DEPLOY_JSON"; exit 4; fi
echo "deployment id=$DEPID"

# Ждём terminal-статуса. Krill: done — ещё не конец, swarm может догонять (start-first).
for i in $(seq 1 40); do
  ST=$(curl -sS -m 20 -X GET "$KRILL/api/v1/deployments/$DEPID" -H "Authorization: Bearer $TOKEN")
  STATE=$(echo "$ST" | jq -r '.status // "unknown"')
  case "$STATE" in
    done|failed|cancelled|error) echo "deployment $STATE after ~$((i*5))s"; break;;
    *) echo "  [$i] status=$STATE";;
  esac
  sleep 5
done
echo "$ST" | jq -r '.log_tail // empty' | tail -40
echo "== Krill status: $STATE =="
if [ "$STATE" != "done" ]; then echo "deploy non-terminal/failed"; exit 5; fi

# Проверка отклика приложения + CSRF-фикс.
echo "== app /login =="
curl -sS -m 15 -o /dev/null -w "login=%{http_code}\n" "https://pochitushki.proshik.com/login"
"$(dirname "$0")/verify-csrf-fix.sh" "https://pochitushki.proshik.com"
echo "== swarm/healthy проверяется с krill-worker-ams: docker ps --filter name=krill-1 (1/1, healthy, рестартов 0, <768M) =="
echo "== метрики/лог — по service.md «Проверка после деплоя» =="