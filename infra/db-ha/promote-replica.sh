#!/usr/bin/env bash
# Promote replica thành primary mới. CHỈ DBA/HẠ TẦNG chạy; KHÔNG gọi từ code app.
# Exit codes: 2=thiếu/sai xác nhận, 3=đối tượng không phải replica, 4=primary chưa bị fence,
#             5=thiếu công cụ promote, 6=promote không hoàn tất.
set -Eeuo pipefail

EXPECTED_CONFIRM="XLINK-PROMOTE-REPLICA"

cat >&2 <<'INTRO'
CẢNH BÁO: script này sẽ thay đổi vai trò database. Đọc README.md trước khi chạy.
- Không được phép ghi vào replica trước khi promote.
- Phải fence primary cũ TRƯỚC (stop instance/DNS/STONITH), nếu không sẽ split-brain.
INTRO

: "${REPLICA_DSN:?Thiếu REPLICA_DSN, ví dụ postgresql://xl_admin:<PASS>@<HOST>:5433/postgres}"
: "${CONFIRM_PROMOTE:?Thiếu CONFIRM_PROMOTE=${EXPECTED_CONFIRM}}"
: "${FENCE_CONFIRMED:?Thiếu FENCE_CONFIRMED=YES}"

if [[ "$CONFIRM_PROMOTE" != "$EXPECTED_CONFIRM" ]]; then
  echo "ABORT: CONFIRM_PROMOTE phải đúng '$EXPECTED_CONFIRM'." >&2
  exit 2
fi
if [[ "$FENCE_CONFIRMED" != "YES" ]]; then
  echo "ABORT: phải đặt FENCE_CONFIRMED=YES sau khi đã cô lập primary cũ." >&2
  exit 2
fi

echo "== Kiểm tra đối tượng promote =="
in_recovery="$(psql "$REPLICA_DSN" -Atqc 'SELECT pg_is_in_recovery();' 2>/dev/null | tr -d '[:space:]' || true)"
if [[ -z "$in_recovery" ]]; then
  echo "ABORT: không kết nối được REPLICA_DSN." >&2
  exit 3
fi
if [[ "$in_recovery" != "t" ]]; then
  echo "ABORT: REPLICA_DSN đang có pg_is_in_recovery()=$in_recovery (tức là ĐANG LÀ PRIMARY)." >&2
  echo "       Không promote một primary. Kiểm tra lại DSN/role." >&2
  exit 3
fi
echo "OK: pg_is_in_recovery()=t (đây là replica)."

receiver_count="$(psql "$REPLICA_DSN" -Atqc 'SELECT count(*) FROM pg_stat_wal_receiver;' 2>/dev/null | tr -d '[:space:]' || true)"
if [[ "$receiver_count" == "0" ]]; then
  echo "CẢNH BÁO: pg_stat_wal_receiver không có row. Replica có thể đã mất kết nối WAL từ lâu." >&2
fi

echo "== Kiểm tra primary cũ đã bị fence chưa =="
if [[ -n "${PRIMARY_DSN:-}" ]]; then
  if psql "$PRIMARY_DSN" -Atqc 'SELECT 1' >/dev/null 2>&1; then
    echo "ABORT: PRIMARY_DSN vẫn trả lời. Dừng lại và fence primary cũ trước khi promote." >&2
    exit 4
  fi
  echo "OK: primary cũ không còn trả lời."
else
  echo "CẢNH BÁO: không có PRIMARY_DSN nên không tự kiểm tra được fencing." >&2
fi

echo "== Thực hiện promote =="
if [[ -n "${PATRONI_SCOPE:-}" ]]; then
  command -v patronictl >/dev/null || { echo "ABORT: cần patronictl trong PATH." >&2; exit 5; }
  patronictl -c "${PATRONI_CONFIG:-/etc/patroni/patroni.yml}" failover "$PATRONI_SCOPE" \
    --candidate "${PATRONI_CANDIDATE:-$(hostname)}" --force
elif [[ -n "${COMPOSE_FILE:-}" ]]; then
  command -v docker >/dev/null || { echo "ABORT: cần docker compose trong PATH." >&2; exit 5; }
  docker compose -f "$COMPOSE_FILE" exec -T -u postgres postgres-replica \
    pg_ctl promote -D "${PGDATA:-/var/lib/postgresql/data}" -m fast
elif [[ -n "${REPLICA_SSH:-}" ]]; then
  ssh "$REPLICA_SSH" "sudo -u postgres pg_ctl promote -D '${PGDATA:-/var/lib/postgresql/data}' -m fast"
else
  echo "ABORT: cần một trong: PATRONI_SCOPE, COMPOSE_FILE hoặc REPLICA_SSH." >&2
  exit 5
fi

echo "== Chờ promote có hiệu lực =="
promoted=0
for ((i = 0; i < 30; i++)); do
  state="$(psql "$REPLICA_DSN" -Atqc 'SELECT pg_is_in_recovery();' 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ "$state" == "f" ]]; then
    promoted=1
    break
  fi
  sleep 1
done
if [[ "$promoted" != "1" ]]; then
  echo "LỖI: sau 30s pg_is_in_recovery() vẫn chưa thành f. Kiểm tra log Postgres." >&2
  exit 6
fi

PGH="${PGBOUNCER_HOST:-127.0.0.1}"
PGP="${PGBOUNCER_PORT:-6432}"

cat <<EOF

============================================================
ĐÃ PROMOTE XONG: replica cũ đã là PRIMARY mới.

1) Đổi route PgBouncer (bắt buộc, trên MỌI instance PgBouncer):
   Trong pgbouncer.ini, khối [databases] WRITE đổi:
       host=postgres-primary   ->   host=postgres-replica
   (hoặc cập nhật DNS pg-primary trỏ tới IP primary mới), rồi:
       psql "host=$PGH port=$PGP dbname=pgbouncer user=pgbouncer_admin" -c 'RELOAD;'
       psql "host=$PGH port=$PGP dbname=pgbouncer user=pgbouncer_admin" -c 'SHOW SERVERS;'

2) Nếu app ĐÃ trỏ PgBouncer: KHÔNG đổi 4 biến URL, chỉ theo dõi reconnect.
   Nếu app CHƯA trỏ PgBouncer, đổi ngay:
       NODE_CNTT_URL=postgresql://xl_app:<PASS>@$PGH:$PGP/xl_cntt?sslmode=require
       NODE_KT_URL=postgresql://xl_app:<PASS>@$PGH:$PGP/xl_kt?sslmode=require
       NODE_CK_URL=postgresql://xl_app:<PASS>@$PGH:$PGP/xl_ck?sslmode=require
       SHARED_DB_URL=postgresql://xl_app:<PASS>@$PGH:$PGP/xl_shared?sslmode=require
   rồi restart gateway/node/sync-service.

3) KHÔNG được trỏ sync-service/read-model dang_ky_hoc_phan vào *_ro.
   Alias *_ro tạm thời có thể giữ trỏ primary mới vì đã có connect_query read-only,
   nhưng phải dựng replica mới(by pg_basebackup từ primary này) rồi trả *_ro về replica.

4) Chạy checklist trong README.md trước khi báo kết thúc incident.
============================================================
EOF
