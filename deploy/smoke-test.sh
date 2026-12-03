#!/usr/bin/env bash
# deploy/smoke-test.sh — kiểm tra ứng dụng đã phục vụ được từ Internet sau deploy.
#   bash deploy/smoke-test.sh http://<VM_HOST>:<PORT>
set -euo pipefail
URL="${1:?Cần URL, vd http://1.2.3.4:8080}"
TRIES="${SMOKE_TRIES:-24}"

echo "==> Smoke test $URL"
for i in $(seq 1 "$TRIES"); do
  if curl -fsS --max-time 5 "$URL/api/health/live" >/dev/null; then
    echo "  [OK] /api/health/live (lần thử $i)"
    break
  fi
  if [ "$i" = "$TRIES" ]; then
    echo "  [FAIL] $URL không phản hồi. Kiểm tra NSG/firewall đã mở cổng chưa."
    exit 1
  fi
  sleep 5
done

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$URL/login.html")
echo "  /login.html -> HTTP $code"
[ "$code" = "200" ] || { echo "  [FAIL] Trang đăng nhập không tải được"; exit 1; }

echo "  /api/health (trạng thái DB, node, Redis, Kafka):"
curl -sS --max-time 15 "$URL/api/health" || echo "  (không lấy được — xem log container)"
echo
echo "==> Smoke test PASSED"
