#!/usr/bin/env bash
# Проверка, что на проде pochitushki применён фикс CsrfOriginFilter для extension-origin.
# После фикса POST /api/v1/posts с Origin chrome-extension:// (и без куки) даёт 401
# (нет сессии -> JwtAuthInterceptor), а не 403 (старый фильтр режет cross-origin).
# Контроль: кросс-сайтовый Origin обязан ОСТАВАТЬСЯ 403.
set -u
BASE="${1:-https://pochitushki.proshik.com}"
API="$BASE/api/v1/posts"
ok=0

code_ext=$(curl -sS -m 20 -X POST -H "Origin: chrome-extension://abc123" \
  -H "Content-Type: application/x-www-form-urlencoded" -d 'url=https://x' -o /dev/null -w "%{http_code}" "$API" 2>/dev/null)
code_evil=$(curl -sS -m 20 -X POST -H "Origin: https://evil.example" \
  -H "Content-Type: application/x-www-form-urlencoded" -d 'url=https://x' -o /dev/null -w "%{http_code}" "$API" 2>/dev/null)

echo "chrome-extension Origin -> $code_ext (expect 401 once fixed; 403 = old filter still deployed)"
echo "evil cross-site Origin  -> $code_evil (must stay 403)"

if [ "$code_ext" = "401" ]; then echo "FIXED: extension-origin exemption is live on $BASE"; ok=1
elif [ "$code_ext" = "403" ]; then echo "NOT-FIXED: extension origin still blocked on $BASE"; ok=0
else echo "UNEXPECTED ($code_ext): server unreachable or different behaviour"; ok=0
fi
[ "$code_evil" = "403" ] || { echo "CONTROL FAILED: evil origin not blocked ($code_evil)"; ok=0; }
exit $([ "$ok" = "1" ] && echo 0 || echo 1)