# DB HA cho XLink — Replication + Failover

> Phạm vi: chỉ cấu hình/runbook hạ tầng trong `infra/db-ha/`. Không đụng vào source `.js`, file `.env` khác hay `README_PROJECT.md`.

## 1. Vấn đề hiện tại

- Có 3 Node DB riêng: `NODE_CNTT_URL`, `NODE_KT_URL`, `NODE_CK_URL` và 1 Shared DB: `SHARED_DB_URL`.
- Node chính và node phụ **cùng `NODE_NAME`, khác `PORT` nhưng đang dùng chung 1 Node DB**. App-level failover (restart/retry process) chỉ cứu được tiến trình, **không cứu được DB**. Node DB chết là cả cụm chết.
- Hiện dùng Neon (SSL, từng cấu hình `rejectUnauthorized:false`), pool tối đa ~10 kết nối/process.

> **Không được phép ghi vào replica.** Replica chỉ nhận WAL từ primary và phục vụ đọc. Mọi `INSERT/UPDATE/DELETE` của gateway, sync-service, read-model `dang_ky_hoc_phan` phải đi qua endpoint **write** (primary).

## 2. Kiến trúc đề xuất

```text
node-primary (PORT A) ─┐
node-standby (PORT B) ─┼─> PgBouncer :6432 ──(write)──> PostgreSQL PRIMARY ──WAL──> PostgreSQL REPLICA
gateway ───────────────┤                         └──(read *_ro)──> REPLICA
sync-service ──────────┘
```

- 4 database logic: `xl_cntt`, `xl_kt`, `xl_ck`, `xl_shared`. Ví dụ compose dùng **1 cluster primary + 1 replica** chứa cả 4 DB. Nếu tách 4 cluster vật lý thì nhân bản cặp primary/replica cho từng cụm và đặt tên tương ứng trong `pgbouncer.ini`.
- Primary bật `wal_level=replica`, `max_wal_senders`, replication slot `xl_replica_slot`. Replica chạy `pg_basebackup`, có `standby.signal`, stream WAL liên tục.
- **PgBouncer là endpoint ổn định**: app chỉ biết `pgbouncer:6432`. Khi primary đổi, chỉ sửa route trong PgBouncer rồi `RELOAD;` — app không phải sửa URL từng service.
- Node primary/standby đều trỏ tới cùng 1 PgBouncer DB; dùng `application_name=node-<NODE_NAME>-<PORT>` để phân biệt trong `pg_stat_activity`.

### Vì sao app failover không thay thế được DB HA

1. App retry chỉ mở lại kết nối; nó **không tạo bản sao dữ liệu**, không có WAL, không đảm bảo durable sau khi primary mất đĩa.
2. App không thể tự promote một standby Postgres: `pg_ctl promote` cần quyền OS/DBA, và phải có cơ chế fencing chống 2 primary.
3. Nếu chỉ retry mà không fencing, có thể ghi vào 2 nơi → **split-brain**, dữ liệu `dang_ky_hoc_phan` bị phân nhánh.
4. Retry không giải quyết stale read: replica lag vẫn trả dữ liệu cũ nếu app tự ý đọc replica.
5. Với Neon, HA là tầng managed: **không chạy `pg_ctl promote` trên Neon**. Compose trong thư mục này là ví dụ tự host/DR; nếu vẫn dùng Neon, giữ endpoint Neon trong `[databases]` và chỉ đổi PgBouncer khi Neon báo failover.

## 3. Chuẩn bị

Tạo file `.env` **ngay trong thư mục này** (không commit):

```env
POSTGRES_USER=xl_admin
POSTGRES_PASSWORD=<secret>
POSTGRES_DB=xl_shared
POSTGRES_APP_USER=xl_app
POSTGRES_APP_PASSWORD=<secret>
POSTGRES_REPLICATION_USER=replicator
POSTGRES_REPLICATION_PASSWORD=<secret>
PG_PRIMARY_PORT=5432
PGBOUNCER_PORT=6432
```

```bash
cp userlist.txt.example userlist.txt
chmod 600 userlist.txt                       # điền secret vào đây, thay các chuỗi THAY_BANG_...
chmod +x promote-replica.sh check-replication.sh
docker compose up -d
```

Service `init-db` sẽ tạo role `xl_app`, role replication, slot `xl_replica_slot` và 4 database. Kiểm tra:

```bash
docker compose exec postgres-primary psql -U "$POSTGRES_USER" -d postgres -Atc \
  "SELECT datname FROM pg_database WHERE datname LIKE 'xl_%' ORDER BY 1;"
```

> Nếu dùng Neon thay vì compose: bỏ qua bước docker, sửa `host=` trong `pgbouncer.ini` thành Neon endpoint, đặt `server_tls_sslmode=verify-full` và trỏ CA bundle. Không dùng `rejectUnauthorized:false` ở app nữa; để PgBouncer terminate TLS và verify chứng chỉ thay thế.

## 4. Trỏ app về PgBouncer

| Biến môi trường | Giá trị (write) | Ghi chú |
|---|---|---|
| `NODE_CNTT_URL` | `postgresql://xl_app:<PASS>@<PGBOUNCER_HOST>:6432/xl_cntt?sslmode=require` | Node của CNTT |
| `NODE_KT_URL` | `postgresql://xl_app:<PASS>@<PGBOUNCER_HOST>:6432/xl_kt?sslmode=require` | Node của KT |
| `NODE_CK_URL` | `postgresql://xl_app:<PASS>@<PGBOUNCER_HOST>:6432/xl_ck?sslmode=require` | Node của CK |
| `SHARED_DB_URL` | `postgresql://xl_app:<PASS>@<PGBOUNCER_HOST>:6432/xl_shared?sslmode=require` | Gateway + sync-service ghi read-model |

- Node chính/phụ dùng **cùng URL**, khác `application_name`: `?application_name=node-${NODE_NAME}-${PORT}`.
- Chỉ dùng alias `*_ro` (`xl_cntt_ro`, `xl_kt_ro`, `xl_ck_ro`, `xl_shared_ro`) cho truy vấn đọc không yêu cầu fresh tuyệt đối. **sync-service ghi `dang_ky_hoc_phan` tuyệt đối không dùng `*_ro`.**
- PgBouncer dùng `pool_mode=transaction`, `default_pool_size=10` — khớp pool ~10/process của app. Nhiều process chỉ xếp hàng client, không nhân số connection Postgres.
- Transaction pooling **không giữ session state**: không dùng `LISTEN/NOTIFY`, temp table, advisory lock session-level, `SET` session, `PREPARE/EXECUTE` SQL-level. Nếu sync-service cần `LISTEN/NOTIFY`, tạo DB alias riêng với `pool_mode=session`.
- Nếu app dùng prepared statement qua driver, giữ `max_prepared_statements=200` trong `pgbouncer.ini`.

## 5. Runbook: primary hỏng

### Bước 0 — Fencing (bắt buộc, làm trước khi promote)

Mục tiêu: **chỉ còn đúng 1 node có thể nhận write**.

```bash
# Cách compose (ví dụ):
docker compose stop postgres-primary

# Hoặc cloud/VM: stop instance, thu hồi IP, update DNS/load balancer,
# hoặc STONITH. Sau đó kiểm tra primary cũ KHÔNG trả lời:
psql "$PRIMARY_DSN" -Atqc 'SELECT 1'   # phải fail/timeout
```

`promote-replica.sh` sẽ **từ chối chạy** nếu `PRIMARY_DSN` vẫn kết nối được.

### Bước 1 — Kiểm tra replica lần cuối

```bash
export PRIMARY_DSN='postgresql://xl_admin:<PASS>@<HOST>:5432/postgres?sslmode=disable'
export REPLICA_DSN='postgresql://xl_admin:<PASS>@<HOST>:5433/postgres?sslmode=disable'
./check-replication.sh
psql "$REPLICA_DSN" -Atqc 'SELECT pg_is_in_recovery();'   # phải trả về t
```

Ghi lại `primary_lsn`/lag để đối chiếu sau này. Nếu lag lớn, cân nhắc chờ replica catch-up trước khi fence (nếu primary còn sống).

### Bước 2 — Promote replica

```bash
export CONFIRM_PROMOTE=XLINK-PROMOTE-REPLICA
export FENCE_CONFIRMED=YES
export COMPOSE_FILE=infra/db-ha/docker-compose.yml   # hoặc PATRONI_SCOPE / REPLICA_SSH
./promote-replica.sh
```

Script tự kiểm tra `pg_is_in_recovery()=t`, tự chờ tới khi `=f`, rồi in lệnh cập nhật URL. Với Patroni, dùng `PATRONI_SCOPE` + `patronictl failover` thay vì `pg_ctl`.

### Bước 3 — Đổi route PgBouncer

```bash
# Trong pgbouncer.ini: đổi host của khối [databases] WRITE từ
#   host=postgres-primary  ->  host=postgres-replica
# (hoặc cập nhật DNS pg-primary trỏ tới IP replica mới), rồi:
psql "host=${PGBOUNCER_HOST:-127.0.0.1} port=6432 dbname=pgbouncer user=pgbouncer_admin" -c 'RELOAD;'
psql "host=${PGBOUNCER_HOST:-127.0.0.1} port=6432 dbname=pgbouncer user=pgbouncer_admin" -c 'SHOW SERVERS;'
```

Phải áp dụng cho **mọi** instance PgBouncer. Không để một nửa trỏ primary cũ, một nửa trỏ primary mới.

### Bước 4 — App

- Nếu app đã trỏ PgBouncer: **không đổi env**. Các server connection cũ tới primary cũ bị đóng bởi `RELOAD`; app reconnect là xong. Theo dõi log vài phút.
- Nếu app còn trỏ thẳng Neon/DB: đổi 4 biến `NODE_*_URL`, `SHARED_DB_URL` theo bảng mục 4 rồi restart gateway/node/sync-service.
- Tạm thời alias `*_ro` có thể trỏ tới primary mới (đã có `connect_query` chặn ghi). Sau khi rebuild replica mới, trả `*_ro` về replica.

### Bước 5 — Dựng lại replica mới

Primary cũ sau khi fence là **stale data dir**, không được join lại làm primary. Phải `pg_basebackup` từ primary mới, tạo lại slot, rồi đưa vào cụm. Cập nhật lại `pgbouncer.ini`/DNS cho khối read.

## 6. Checklist sau failover

- [ ] `SELECT pg_is_in_recovery();` trên primary mới = `f`; `SHOW default_transaction_read_only;` = `off`.
- [ ] `pg_stat_replication` trên primary mới có standby mới, lag dưới ngưỡng (`MAX_LAG_BYTES`, `MAX_LAG_SECONDS`).
- [ ] PgBouncer `SHOW SERVERS;` không có host cũ; `SHOW POOLS;`/`SHOW CLIENTS;` không có client kẹt.
- [ ] Test ghi từng DB `xl_cntt`, `xl_kt`, `xl_ck`, `xl_shared` qua endpoint write.
- [ ] sync-service ghi bản ghi thử vào `dang_ky_hoc_phan`; gateway đọc thấy bản ghi đó.
- [ ] Node chính/phụ cùng `NODE_NAME` nhưng khác `PORT` đều kết nối được; `application_name` hiện đúng trong `pg_stat_activity`.
- [ ] Không có lỗi SSL/auth trong log app (đặc biệt là lỗi `rejectUnauthorized` cũ).
- [ ] Kiểm tra idempotency cho request bị retry trong lúc failover (tránh ghi đôi đăng ký).
- [ ] Cập nhật dashboard/alerting, DNS, certificate, backup schedule sang primary mới.

## 7. Chống split-brain — nguyên tắc nhớ

1. **Fence trước, promote sau.** Không bao giờ promote khi primary cũ còn nhận được kết nối.
2. Replica đã promote thì primary cũ chỉ là stale storage; rebuild, đừng "bật lại cho đỡ công".
3. Mọi thay đổi route phải đồng nhất trên toàn bộ PgBouncer/DNS.
4. Nếu cần RPO=0, bật `synchronous_standby_names='xl_replica'` và chấp nhận độ trễ ghi khi replica mất. Cấu hình mặc định trong compose là async để ưu tiên availability.
5. Dùng replication slot để primary không xoá WAL khi replica tạm ngắt; nhưng vẫn phải monitor `pg_replication_slots.active` và đĩa WAL.

## 8. Giới hạn

- **Không thể tự promote từ code app.** Script/runbook này cần DBA hoặc hạ tầng có quyền OS/DB thực thi.
- Tự động hoàn toàn cần Patroni/etcd/Consul + VIP (ngoài phạm vi thư mục này). Ở đây là bán tự động có guard xác nhận.
- Compose ví dụ chưa HA luôn PgBouncer (cần ≥2 instance + VIP/DNS), chưa backup/PITR, chưa auto TLS cert, chưa xử lý migration schema trong lúc failover.
- Với Neon: Neon tự failover nội bộ; không dùng `pg_ctl promote`, không giả vờ replicate sang Postgres tự host trừ khi bạn chủ động thiết kế DR riêng.
