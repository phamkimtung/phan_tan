#!/usr/bin/env bash
# Kiểm tra streaming replication: pg_stat_replication (primary) + pg_stat_wal_receiver (replica).
# Exit 0 = khỏe, exit 1 = mất replication hoặc lag vượt ngưỡng/đối tượng sai role.
# Dùng DSN có quyền pg_monitor/superuser (xl_admin), không dùng xl_app.
set -Eeuo pipefail
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-5}"

: "${PRIMARY_DSN:?Thiếu PRIMARY_DSN=postgresql://xl_admin:<PASS>@<HOST>:5432/postgres}"
: "${REPLICA_DSN:?Thiếu REPLICA_DSN=postgresql://xl_admin:<PASS>@<HOST>:5433/postgres}"

MAX_LAG_BYTES="${MAX_LAG_BYTES:-67108864}"   # 64 MB
MAX_LAG_SECONDS="${MAX_LAG_SECONDS:-30}"     # 30 giây
fail=0

echo "== 1) PRIMARY: pg_current_wal_lsn() / pg_stat_replication =="
if ! primary_lsn="$(psql "$PRIMARY_DSN" -Atqc 'SELECT pg_current_wal_lsn();' 2>&1)"; then
  echo "LỖI: không kết nối được primary: $primary_lsn" >&2
  exit 1
fi

psql "$PRIMARY_DSN" -P pager=off -c "
  SELECT application_name, state, sync_state,
         pg_wal_lsn_diff(sent_lsn, replay_lsn) AS replay_lag_bytes,
         replay_lag
  FROM pg_stat_replication
  ORDER BY replay_lag DESC NULLS LAST;" || true

primary_stat="$(psql "$PRIMARY_DSN" -Atqc "
  SELECT count(*),
         coalesce(max(pg_wal_lsn_diff(sent_lsn, replay_lsn)), 0)::bigint,
         coalesce(max(EXTRACT(EPOCH FROM replay_lag))::bigint, 0)
  FROM pg_stat_replication;" 2>/dev/null || true)"
[[ -n "$primary_stat" ]] || primary_stat="0|0|0"
IFS='|' read -r standby_count replay_bytes replay_seconds <<<"$primary_stat"
echo "primary_lsn=$primary_lsn standby_count=$standby_count replay_lag_bytes=$replay_bytes replay_lag_seconds=$replay_seconds"

if (( standby_count < 1 )); then
  echo "LỖI: không có standby nào trong pg_stat_replication." >&2
  fail=1
fi
if (( replay_bytes > MAX_LAG_BYTES )); then
  echo "LỖI: replay_lag_bytes=$replay_bytes > $MAX_LAG_BYTES." >&2
  fail=1
fi
if (( replay_seconds > MAX_LAG_SECONDS )); then
  echo "LỖI: replay_lag_seconds=$replay_seconds > $MAX_LAG_SECONDS." >&2
  fail=1
fi

echo "== 2) REPLICA: pg_stat_wal_receiver =="
in_recovery="$(psql "$REPLICA_DSN" -Atqc 'SELECT pg_is_in_recovery();' 2>/dev/null | tr -d '[:space:]' || true)"
if [[ "$in_recovery" != "t" ]]; then
  echo "LỖI: REPLICA_DSN có pg_is_in_recovery()=${in_recovery:-<không kết nối được>}; đây không còn là replica." >&2
  fail=1
fi

psql "$REPLICA_DSN" -P pager=off -c "
  SELECT status, sender_host, sender_port, receive_start_lsn, received_lsn,
         latest_end_lsn, latest_end_time, now() - latest_end_time AS receiver_delay
  FROM pg_stat_wal_receiver;" || true

receiver_stat="$(psql "$REPLICA_DSN" -Atqc "
  SELECT count(*),
         coalesce(bool_or(status = 'streaming'), false)::int,
         coalesce(max(pg_wal_lsn_diff('$primary_lsn'::pg_lsn, latest_end_lsn)), 0)::bigint,
         coalesce(max(EXTRACT(EPOCH FROM now() - latest_end_time))::bigint, 0)
  FROM pg_stat_wal_receiver;" 2>/dev/null || true)"
[[ -n "$receiver_stat" ]] || receiver_stat="0|0|0|0"
IFS='|' read -r receiver_count streaming receiver_lag_bytes receiver_lag_seconds <<<"$receiver_stat"
echo "receiver_count=$receiver_count streaming=$streaming receiver_lag_bytes=$receiver_lag_bytes receiver_lag_seconds=$receiver_lag_seconds"

if (( receiver_count < 1 )); then
  echo "LỖI: pg_stat_wal_receiver không có row — replica không stream WAL." >&2
  fail=1
fi
if [[ "$streaming" != "1" ]]; then
  echo "LỖI: WAL receiver không ở trạng thái streaming." >&2
  fail=1
fi
if (( receiver_lag_bytes > MAX_LAG_BYTES )); then
  echo "LỖI: receiver_lag_bytes=$receiver_lag_bytes > $MAX_LAG_BYTES." >&2
  fail=1
fi
if (( receiver_lag_seconds > MAX_LAG_SECONDS )); then
  echo "LỖI: receiver_lag_seconds=$receiver_lag_seconds > $MAX_LAG_SECONDS." >&2
  fail=1
fi

if (( fail == 0 )); then
  echo "OK: replication healthy (lag < ${MAX_LAG_BYTES} bytes / ${MAX_LAG_SECONDS}s)."
  exit 0
fi

echo "FAIL: kiểm tra lại replication trước khi failover." >&2
exit 1
