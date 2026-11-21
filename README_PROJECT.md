# XLink — Project Guide

Tài liệu này mô tả cấu trúc, cách vận hành và các cơ chế bảo vệ của dự án đăng ký
học phần phân tán. File này bổ sung cho [`README.md`](./README.md); khi có khác
biệt, **code trong repo là nguồn sự thật**.

## 1. Dự án làm gì?

XLink là ứng dụng web cho phép:

- Sinh viên đăng nhập, xem lớp học phần đang mở và lọc theo khoa.
- Giữ chỗ (trạng thái `PENDING`) rồi xác nhận tất cả lớp đang giữ (`CONFIRMED`).
- Hủy lớp đã giữ hoặc đã xác nhận.
- Xem thời khóa biểu các lớp đã xác nhận; trang lịch chỉ đọc.
- Giảng viên chấm điểm 0–10 (bước 0,1) cho sinh viên đã xác nhận lớp và hoàn
  thiện dữ liệu điều kiện tiên quyết.
- Hệ thống chặn đăng ký nếu sinh viên chưa đạt môn tiên quyết, trừ trường hợp
  học song hành (`SONG_HANH`) đúng học kỳ/năm học.

Dữ liệu đăng ký được ghi tại **Node DB của khoa sở hữu lớp** và đồng bộ bất đồng
bộ sang Shared DB qua Kafka (Outbox Pattern, eventual consistency). Redis là lớp
giảm tải; PostgreSQL là chốt chặn cuối.

> **Không có giới hạn tổng tín chỉ** trong code hiện tại. Trường `so_tin_chi`
> chỉ dùng để hiển thị số tín chỉ của từng lớp.

## 2. Kiến trúc tổng quan

```text
Browser
  │ HTTP + token phiên theo tab (Authorization: Bearer)
  │ (cookie session chỉ là fallback cho client cũ)
  ▼
auth-service (Gateway, 3000)
  ├── phục vụ frontend/
  ├── đăng nhập, token phiên theo tab, phân quyền
  ├── aggregator danh sách lớp từ 3 Node
  ├── kiểm tra tiên quyết qua Evaluate Service
  └── router đăng ký/xác nhận/hủy tới Node sở hữu lớp
        ├── registration-service CNTT (3001) ── Node DB CNTT
        ├── registration-service KT   (3002) ── Node DB KT
        └── registration-service CK   (3003) ── Node DB CK

evaluate-service (3004): chấm điểm, kiểm tra tiên quyết
sync-service     (3005): Kafka consumer → Shared DB
Shared DB (NeonDB): metadata, tài khoản, kết quả học tập, read-model đăng ký
Kafka (Aiven): node-cntt-events, node-kt-events, node-ck-events
Redis (Upstash): slot counter, khóa, cache đọc, rate limit
```

Gateway gửi mã sinh viên tới Node qua header `x-user-ma-sv`. Các Node **không
được mở trực tiếp ra Internet**; chúng tin header nội bộ do Gateway truyền vào.

## 3. Cấu trúc mã nguồn

| Thư mục/tệp | Trách nhiệm |
|---|---|
| `auth-service/server.js` | Express Gateway, xác thực token/session, aggregator, router đăng ký, health |
| `auth-service/config/db.js` | Pool Shared DB + 3 Node DB |
| `auth-service/controllers/` | Đăng nhập/đăng xuất, thông tin tài khoản, khoa |
| `auth-service/lib/sessionToken.js` | Ký/xác thực token phiên theo tab (HMAC-SHA256) |
| `auth-service/lib/guards.js` | Rate limit Redis + admission control |
| `auth-service/lib/nodeClient.js` | Timeout, circuit breaker, bulkhead khi gọi Node/Evaluate |
| `auth-service/routes/` | `/api/login`, `/api/logout`, `/api/me`, `/api/accounts`, `/api/khoa` |
| `registration-service/server.js` | Khởi tạo Node theo `NODE_NAME` + `PORT` |
| `registration-service/controllers/registrationController.js` | Lớp, giữ chỗ, xác nhận hàng loạt, hủy |
| `registration-service/lib/slotCounter.js` | Lua giữ/hoàn slot Redis nguyên tử |
| `registration-service/lib/concurrency.js` | Khóa SV, timeout transaction, retry deadlock |
| `registration-service/lib/classCache.js` | Cache đọc + single flight |
| `registration-service/lib/holdPolicy.js` | Hạn giữ chỗ + dọn hold quá hạn trong transaction |
| `registration-service/lib/outboxPayload.js` | Payload outbox dùng chung |
| `registration-service/services/holdExpiry.js` | Job tự hủy hold `PENDING` quá hạn |
| `registration-service/services/outboxPublisher.js` | Quét outbox, publish Kafka |
| `registration-service/services/outboxCleanup.js` | Dọn event outbox `SENT` quá hạn theo batch |
| `registration-service/migrations/005_outbox_cleanup_index.sql` | Index cleanup outbox + backfill theo `ma_gd` |
| `registration-service/services/slotReconciler.js` | Đối soát bộ đếm Redis với DB |
| `registration-service/migrations/002_concurrency_safety.sql` | Unique index + trigger biên sĩ số |
| `registration-service/migrations/003_lost_update_deadlock.sql` | `version`, trigger suy ra sĩ số, index |
| `registration-service/migrations/004_hold_expiry.sql` | Backfill `han_giu_cho`, trigger + index hold quá hạn |
| `registration-service/routes/registrationRoutes.js` | API nội bộ Node (đã bọc `asyncHandler`) |
| `registration-service/init-db.js` | Nạp dữ liệu mẫu cho Node được chọn |
| `evaluate-service/` | Chấm điểm + kiểm tra tiên quyết |
| `evaluate-service/services/gradeService.js` | Roster, lưu điểm, ngưỡng đạt 4.0 |
| `evaluate-service/services/prerequisiteService.js` | Logic `TIEN_QUYET` / `SONG_HANH`, check đơn + batch |
| `evaluate-service/services/prerequisiteCache.js` | Cache catalog + điểm SV (L1 RAM/L2 Redis), single-flight, invalidate khi chấm điểm |
| `sync-service/` | Kafka consumer, dedupe, upsert read-model |
| `sync-service/services/registrationProjection.js` | Chuẩn hóa event + upsert idempotent |
| `sync-service/services/syncConsumer.js` | Retry, DLQ, commit offset sau DB commit |
| `sync-service/services/dlq.js` | Publish `<topic>.dlq` + ghi `dead_letter_event` |
| `sync-service/migrations/002_dlq.sql` | Bảng DLQ + view `dlq_stats` |
| `sync-service/migrations/003_prereq_read_index.sql` | Covering index đọc điểm tiên quyết |
| `scripts/audit-drift.js` | Đối soát Node DB ↔ Shared DB (chỉ đọc) |
| `scripts/backfill-shared.js` | Backfill idempotent Node DB → Shared DB |
| `scripts/cleanup-outbox.js` | Dọn outbox thủ công/cron |
| `scripts/replay-dlq.js` | Phát lại event DLQ |
| `shared/redis.js` | Redis client dùng chung, timeout, fail-open |
| `shared/lock.js` | Khóa `SET NX PX`, chờ ngắn, mở khóa bằng Lua |
| `shared/runtime.js` | Process guard, HTTP safety, `asyncHandler`, deadline, probe |
| `frontend/` | HTML/CSS/JS thuần |
| `frontend/js/dashboard.js` | Tải lớp, đăng ký, xác nhận, hủy, chấm điểm, tiên quyết |
| `frontend/js/tabSync.js` | Đồng bộ tab + khóa thao tác UI |
| `db.txt` | DDL Shared DB và Node DB |
| `seed.js` | Dữ liệu mẫu Shared DB |
| `.env.example` | Mẫu biến môi trường |
| `package.json` | Scripts điều phối |

## 4. Công nghệ và phụ thuộc

- Node.js 18+ (khuyến nghị 20+), npm.
- Express 5 cho `auth-service` và `evaluate-service`; Express 4 cho
  `registration-service` và `sync-service`. Các route async của Express 4 được
  bọc `asyncHandler` để lỗi đi vào middleware thay vì làm chết process.
- PostgreSQL/NeonDB cho lưu trữ.
- Redis/Upstash: slot counter, khóa phân tán, cache, rate limit.
- `express-session` cho phiên dự phòng qua cookie (tương thích ngược).
- Token phiên theo tab: HMAC-SHA256 bằng `SESSION_SECRET`, lưu ở `sessionStorage`
  và gửi qua `Authorization: Bearer`.
- KafkaJS cho Outbox/Sync khi đã cấu hình broker.
- Frontend HTML/CSS/JavaScript thuần.

Kafka và Sync Service **không bắt buộc** cho luồng đăng ký cốt lõi:

- Nếu chưa cấu hình Kafka → Outbox giữ `PENDING`; đặt
  `SHARED_SYNC_MODE=sync` để Gateway ghi trực tiếp Shared DB.
- Nếu đã cấu hình Kafka → mặc định `SHARED_SYNC_MODE=kafka`; Sync Service cập
  nhật Shared DB từ event.

## 5. Cấu hình môi trường

Từ PowerShell tại thư mục gốc:

```powershell
Copy-Item .env.example .env
```

Các biến chính:

| Biến | Ý nghĩa |
|---|---|
| `SHARED_DB_URL` | PostgreSQL connection string Shared DB |
| `NODE_CNTT_URL`, `NODE_KT_URL`, `NODE_CK_URL` | Connection string 3 Node DB |
| `UPSTASH_REDIS_URL` | Redis URL (`rediss://...`) |
| `REDIS_ENABLED` | `true`/`false`; tắt để fallback hoàn toàn về DB |
| `REDIS_CONNECT_TIMEOUT_MS`, `REDIS_CMD_TIMEOUT_MS` | Timeout kết nối/lệnh Redis |
| `SLOT_COUNTER_TTL_SEC` | TTL bộ đếm slot; mặc định `21600` |
| `SLOT_RECONCILE_INTERVAL_MS` | Chu kỳ đối soát slot; mặc định `60000` |
| `HOLD_TTL_MINUTES` | Thời hạn giữ chỗ `PENDING` trước khi tự hủy; mặc định `5` |
| `HOLD_EXPIRY_ENABLED` | Bật/tắt job dọn hold quá hạn; mặc định `true` |
| `HOLD_EXPIRY_SWEEP_INTERVAL_MS` | Chu kỳ quét hold quá hạn; mặc định `15000` |
| `HOLD_EXPIRY_BATCH_SIZE` | Số hold tối đa mỗi vòng quét; mặc định `100` |
| `READ_CACHE_TTL_SEC` | TTL cache đọc; mặc định `2` giây |
| `CLASS_META_TTL_SEC` | TTL cache metadata lớp ở Gateway; mặc định `30` |
| `PERIOD_CACHE_TTL_SEC`, `COURSES_CACHE_TTL_SEC` | TTL cache đợt đăng ký / danh mục môn ở Gateway; mặc định `30` / `60` |
| `MY_CLASSES_SYNC_TTL_SEC` | Chế độ sync/dual: giãn cách ghi read-model `my-classes`; mặc định `10` |
| `PREREQ_CACHE_ENABLED` | Bật cache tiên quyết ở Evaluate; mặc định `true` |
| `PREREQ_CATALOG_TTL_SEC` | TTL cache quy tắc tiên quyết; mặc định `300` |
| `PREREQ_STUDENT_TTL_SEC` | TTL cache điểm của một SV; mặc định `60` |
| `PREREQ_CACHE_STALE_IF_ERROR_SEC` | Dùng cache cũ khi Shared DB lỗi; mặc định `300` (`0` = tắt) |
| `PREREQ_CACHE_MAX_ENTRIES` | Trần số entry L1 trong Evaluate; mặc định `20000` |
| `PREREQ_CACHE_LOAD_CONCURRENCY` | Số query Shared DB đồng thời khi cache lạnh; mặc định `10` |
| `STUDENT_LOCK_TTL_MS`, `STUDENT_LOCK_WAIT_MS` | Khóa theo SV tại Node |
| `GATEWAY_LOCK_TTL_MS`, `GATEWAY_LOCK_WAIT_MS` | Khóa theo tài khoản tại Gateway |
| `LOCK_RETRY_MS` | Chu kỳ thử lại khóa; mặc định `40` ms |
| `REGISTER_RATE_LIMIT` | Số lần đăng ký / SV / cửa sổ; mặc định `5` |
| `WRITE_RATE_LIMIT` | Số lần ghi khác / SV / cửa sổ; mặc định `10` |
| `REGISTER_RATE_WINDOW_SEC` | Cửa sổ rate limit; mặc định `10` giây |
| `REGISTER_MAX_INFLIGHT` | Request ghi đồng thời tối đa ở Gateway; mặc định `200` |
| `NODE_READ_TIMEOUT_MS` | Timeout GET tới Node; mặc định `2500` |
| `NODE_WRITE_TIMEOUT_MS` | Timeout POST tới Node; mặc định `8000` |
| `EVALUATE_TIMEOUT_MS` | Timeout gọi Evaluate; mặc định `2000` |
| `PREREQUISITE_TIMEOUT_MS` | Hạn riêng cho kiểm tra tiên quyết; mặc định `3000` |
| `GATEWAY_REQUEST_TIMEOUT_MS` | Hạn toàn request ở Gateway; mặc định `15000` |
| `NODE_BREAKER_FAILURES` | Số lỗi liên tiếp mở mạch; mặc định `5` |
| `NODE_BREAKER_OPEN_MS` | Giữ mạch mở; mặc định `10000` |
| `NODE_BREAKER_HALF_OPEN_MAX` | Số probe half-open; mặc định `1` |
| `NODE_CLIENT_MAX_INFLIGHT` | Bulkhead mỗi service đích; mặc định `32` |
| `HEALTH_PROBE_TIMEOUT_MS` | Hạn mỗi probe health; `.env` đặt `5000` vì Neon cần làm nóng kết nối ở lần đầu |
| `REQUEST_TIMEOUT_MS` | Hạn request ở registration/evaluate; mặc định `20000` |
| `SHUTDOWN_TIMEOUT_MS` | Hạn tắt an toàn; mặc định `10000` |
| `HTTP_REQUEST_TIMEOUT_MS` | Timeout socket request; mặc định `25000` |
| `HTTP_HEADERS_TIMEOUT_MS` | Timeout nhận header; `.env.example` đặt `66000` |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | Giữ kết nối keep-alive; mặc định `65000` |
| `PG_POOL_MAX` | Số kết nối tối đa **mỗi pool**; mặc định `10` (một process có thể có nhiều pool) |
| `PG_POOL_MAX_SYNC` | Override riêng cho Sync Service; mặc định `5`, fallback về `PG_POOL_MAX` nếu không đặt |
| `PG_CONNECT_TIMEOUT_MS`, `PG_IDLE_TIMEOUT_MS` | Timeout kết nối/nhàn rỗi |
| `PG_STATEMENT_TIMEOUT_MS`, `PG_QUERY_TIMEOUT_MS` | Timeout câu lệnh/truy vấn |
| `DB_LOCK_TIMEOUT_MS` | Chờ khóa transaction; mặc định `3000` |
| `DB_STATEMENT_TIMEOUT_MS` | Chạy câu lệnh trong transaction; mặc định `8000` |
| `DEADLOCK_RETRY_MAX` | Số lần thử lại transaction; mặc định `3` |
| `DEADLOCK_RETRY_BASE_MS` | Backoff cơ sở; mặc định `20` |
| `DB_ADVISORY_LOCK` | Bật khóa `pg_advisory_xact_lock` theo SV; mặc định `true` |
| `AUTH_SERVICE_PORT` | Cổng Gateway; mặc định `3000` |
| `EVALUATE_SERVICE_PORT` | Cổng Evaluate; mặc định `3004` |
| `SYNC_SERVICE_PORT` | Cổng Sync; mặc định `3005` |
| `NODE_CNTT_URL_INTERNAL`, `NODE_KT_URL_INTERNAL`, `NODE_CK_URL_INTERNAL` | URL nội bộ Gateway gọi Node |
| `EVALUATE_SERVICE_URL` | URL nội bộ Gateway gọi Evaluate |
| `SESSION_SECRET` | Khóa ký cookie session và token phiên theo tab; dùng chuỗi ngẫu nhiên |
| `AUTH_TOKEN_TTL_SEC` | Thời hạn token phiên theo tab (giây); mặc định `86400` (24 giờ) |
| `KAFKA_BOOTSTRAP_SERVERS` | Kafka broker; tùy chọn |
| `KAFKA_USER`, `KAFKA_PASSWORD` | Thông tin xác thực Kafka |
| `KAFKA_SASL_MECHANISM` | `plain`, `scram-sha-256`, `scram-sha-512`, `none` |
| `KAFKA_SSL` | Bật/tắt SSL; mặc định `true` |
| `KAFKA_CA_CERT_PATH` | Đường dẫn `ca.pem` của Aiven |
| `KAFKA_TOPIC_PREFIX` | Tiền tố topic; mặc định `node` |
| `KAFKA_CONSUMER_GROUP`, `KAFKA_CONSUMER_NAME` | Consumer group/instance |
| `KAFKA_FROM_BEGINNING` | Đọc từ đầu topic khi khởi động |
| `OUTBOX_POLL_INTERVAL_MS` | Chu kỳ quét outbox; mặc định `2000` |
| `OUTBOX_BATCH_SIZE` | Số event mỗi batch; mặc định `50` |
| `OUTBOX_CLEANUP_ENABLED` | Bật/tắt dọn outbox `SENT`; mặc định `true` |
| `OUTBOX_RETENTION_DAYS` | Giữ event `SENT` bao nhiêu ngày; mặc định `7` |
| `OUTBOX_CLEANUP_INTERVAL_MS` | Chu kỳ dọn outbox; mặc định `21600000` (6 giờ) |
| `OUTBOX_CLEANUP_BATCH_SIZE`, `OUTBOX_CLEANUP_MAX_BATCHES` | Giới hạn batch mỗi vòng dọn |
| `KAFKA_DLQ_TOPIC_SUFFIX` | Hậu tố topic DLQ; mặc định `.dlq` |
| `SHARED_SYNC_MODE` | `kafka`, `sync` hoặc `dual` |
| `SYNC_MAX_RETRIES`, `SYNC_RETRY_BASE_MS`, `SYNC_RESTART_DELAY_MS` | Retry/restart consumer |

Connection string và mật khẩu thật là bí mật; không ghi vào README, mã nguồn
hoặc Git. Các script npm tự gán `NODE_NAME`/`PORT` cho 3 Node, nên các biến
`NODE_*_PORT` trong `.env.example` không được các script đó đọc.

## 6. Chuẩn bị database

1. Tạo 1 Shared DB và 3 Node DB trên Neon.
2. Dùng `db.txt` tạo schema Shared DB, sau đó chạy schema Node tương ứng trên
   từng Node DB.
3. Chạy migration (idempotent):

   ```powershell
   npm install
   npm install --prefix auth-service
   npm install --prefix registration-service
   npm install --prefix evaluate-service
   npm install --prefix sync-service

   npm run migrate:shared
   npm run migrate:reg
   npm run kafka:topics   # nếu dùng Kafka
   ```

- `migrate:shared` áp dụng `001_shared_sync.sql` (read-model) và
  `003_registration_request.sql` (hàng đợi bền bỉ).
- `migrate:reg` áp dụng `002_concurrency_safety.sql`,
  `003_lost_update_deadlock.sql`, `004_hold_expiry.sql`,
  `005_idempotency.sql` (replay response POST) và
  `005_outbox_cleanup_index.sql` trên cả 3 Node DB.

Nếu phát hiện đăng ký trùng, chạy `npm run audit:slots`, `npm run fix:slots`
   (dry-run), `npm run fix:slots:apply` rồi `npm run migrate:reg` lại. Migration
   004 backfill `han_giu_cho` cho PENDING cũ và thêm trigger/index cho job hủy
   giữ chỗ quá hạn. Bắt buộc chạy migrations này **trước khi** bật idempotency
   và hàng đợi trong production (chưa chạy thì middleware fail-open).

4. Dữ liệu mẫu (chỉ môi trường phát triển):

   ```powershell
   npm run seed
   npm run init:reg-db
   ```

Không chạy seed/init/fix trên dữ liệu thật khi chưa xác nhận ảnh hưởng và có
kế hoạch sao lưu.

## 7. Cài đặt và khởi động

```powershell
npm install
npm install --prefix auth-service
npm install --prefix registration-service
npm install --prefix evaluate-service
npm install --prefix sync-service
npm start
```

Mở `http://localhost:3000`. **Một lệnh `npm start` chạy toàn bộ 10 tiến trình:**
Gateway, Evaluate, Sync, 3 Node chính, 3 Node phụ và worker hàng đợi.
`concurrently` tự khởi động lại process thoát bất thường sau ~1 giây
(`--restart-tries -1 --restart-after 1000`) và **không** dùng `--kill-others`.

Để failover dùng được node phụ, `.env` phải có:

```env
NODE_CNTT_URLS_INTERNAL=http://localhost:3001,http://localhost:3011
NODE_KT_URLS_INTERNAL=http://localhost:3002,http://localhost:3012
NODE_CK_URLS_INTERNAL=http://localhost:3003,http://localhost:3013
```

`.env.example` đã khai báo sẵn các dòng này. Node phụ dùng **cùng `NODE_NAME`,
cùng Node DB, chỉ khác `PORT`** và có `BACKGROUND_JOBS_ENABLED=false`.

Nếu máy yếu hoặc không cần dự phòng, dùng `npm run start:core` (7 tiến trình,
không có node phụ). Có thể chạy riêng `npm run start:standby` nếu đã dùng
`start:core`.

> Vì `concurrently` tự restart, khi bạn kill thử process 3001 thì node chính sẽ
> dựng lại sau ~1 giây. Để quan sát rõ standby nhận request, dùng
> `npm run verify:failover` hoặc chạy riêng `start:core` + `start:standby`
> ngoài supervisor tự restart.

Chạy riêng:

```powershell
npm run start:reg
npm run start:evaluate
npm run start:sync
npm run start:auth
```

Các script chính:

| Lệnh | Tác dụng |
|---|---|
| `npm start` | **Tất cả**: Gateway + Evaluate + Sync + 3 Node + 3 standby + worker (10 process) |
| `npm run start:core` | Bản nhẹ: 7 process, không có node phụ |
| `npm run start:auth` | Gateway (3000) |
| `npm run start:evaluate` | Evaluate (3004) |
| `npm run start:sync` | Sync (3005) |
| `npm run start:reg` | Cả 3 Node |
| `npm run start:standby` | Cả 3 node phụ |
| `npm run start:cntt-extra` / `kt-extra` / `ck-extra` | Thêm 1 process cho đúng khoa đó (cùng DB, khác PORT) |
| `npm run start:extra` | Cả 3 process mở rộng |
| `npm run start:reg-queue` | Worker hàng đợi chuyên trách; đã có trong `npm start`, dùng riêng khi muốn tách process |
| `npm run start:cntt` / `start:kt` / `start:ck` | Một Node |
| `npm run start:cntt-standby` / `start:kt-standby` / `start:ck-standby` | Node phụ cùng `NODE_NAME`, khác `PORT`, tắt job nền |
| `npm run dev` | Toàn hệ thống với `--watch` |
| `npm run migrate:shared` | Migration Shared DB |
| `npm run migrate:reg` | Migration 002 + 003 + 004 trên 3 Node |
| `npm run kafka:topics` | Tạo topic Kafka |
| `npm run seed` | Dữ liệu mẫu Shared DB |
| `npm run init:reg-db` | Dữ liệu mẫu 3 Node |
| `npm run audit:slots` | Audit trùng/oversell/lệch sĩ số (chỉ đọc) |
| `npm run audit:drift` | Đối soát Node DB ↔ Shared DB (chỉ đọc, exit 1 nếu lệch) |
| `npm run backfill:shared` | Backfill Node DB → Shared DB (idempotent; `--dry-run`) |
| `npm run cleanup:outbox` | Dọn outbox `SENT` quá hạn (mặc định 7 ngày) |
| `npm run replay:dlq` | Phát lại event DLQ về topic nguồn |
| `npm run audit:concurrency` | Audit `version`, trigger, sĩ số (chỉ đọc) |
| `npm run audit:prereq` | Audit tiên quyết/kết quả học tập (chỉ đọc) |
| `npm run fix:slots` / `fix:slots:apply` | Sửa dữ liệu slot (dry-run / ghi thật) |
| `npm run verify:slot` | Kiểm chứng slot counter Redis |
| `npm run verify:locks` | Kiểm chứng Lost Update thật |
| `npm run verify:tab-lock` | Kiểm chứng khóa 2 tab |
| `npm run verify:failover` | Kiểm chứng chống treo khi Node sập |
| `npm run verify:crash` | Kiểm chứng process crash |
| `npm run test:auth` / `test:evaluate` / `test:reg` / `test:runtime` / `test:sync` | Unit test |

## 8. Luồng đăng ký học phần

1. Giao diện tải danh sách lớp mở, lớp đã đăng ký và trạng thái tiên quyết qua
   Gateway.
2. `POST /api/registration/register`:
   - Gateway chặn sớm nếu Redis báo hết chỗ.
   - Gateway đọc `my-classes` từ cả 3 Node; thiếu một Node → `503`, không ghi.
   - Gateway lấy đúng lớp đích, gọi Evaluate kiểm tra tiên quyết. Evaluate
     đọc từ cache read-model (L1 RAM + L2 Redis); Shared DB chỉ bị gọi khi
     cache miss/hết hạn.
   - Gateway kiểm tra trùng lịch, rồi gọi Node sở hữu lớp.
   - Node giữ slot Redis (nếu có), mở transaction DB, dọn hold quá hạn của SV,
     `INSERT` đăng ký `PENDING` kèm `han_giu_cho = now + HOLD_TTL_MINUTES` +
     outbox `COURSE_HELD`, commit.
3. Job `holdExpiry` của mỗi Node quét định kỳ:
   - Hold `PENDING` quá `han_giu_cho` bị compare-and-set sang `CANCELLED`.
   - Hoàn slot DB + Redis, xóa cache, ghi outbox `COURSE_CANCELLED`.
   - `my-classes` cũng lọc hold quá hạn, nên UI không hiển thị hold đã chết dù
     job chưa kịp chạy.
4. `POST /api/registration/confirm-all`:
   - Đọc tất cả lớp `PENDING` từ 3 Node; thiếu Node → `503`, không xác nhận.
   - Kiểm tra lại tiên quyết cho tất cả lớp `PENDING` bằng **một** lần
     `check-batch` (không gọi tuần tự từng môn).
   - Gọi `confirm-batch` trên từng Node; Node chỉ chuyển `PENDING → CONFIRMED`
     khi còn hạn, ghi outbox `COURSE_REGISTERED`. Hold quá hạn bị hủy và trả
     `409 HOLD_EXPIRED` (hoặc xác nhận một phần kèm `ma_lop_het_han`).
5. `POST /api/registration/cancel`:
   - Node khóa lớp theo thứ tự cố định, chuyển trạng thái sang `CANCELLED`
     bằng compare-and-set, hoàn slot đúng một lần, ghi outbox `COURSE_CANCELLED`.
6. Sync Service tiêu thụ event và cập nhật read-model Shared DB. Đây là
   eventual consistency; Gateway trả kết quả trước khi Shared DB cập nhật.
7. Giảng viên chấm điểm 0–10 (tối đa 1 chữ số thập phân) cho sinh viên đã xác
   nhận lớp. Điểm `>= 4.0` → `DAT`; thấp hơn → `KHONG_DAT`.
8. Khi đăng ký/xác nhận, Evaluate đối chiếu điểm `DAT` với `diem_toi_thieu`.
   `SONG_HANH` được chấp nhận nếu sinh viên đang đăng ký môn tiên quyết trong
   cùng `hoc_ky` và `nam_hoc`.

Node ghi outbox trong cùng transaction nghiệp vụ. Nếu chưa cấu hình Kafka, đặt
`SHARED_SYNC_MODE=sync` để Gateway ghi trực tiếp Shared DB.

### Giảm tải Shared DB khi kiểm tra tiên quyết

Trước đây mỗi lần UI tải trang, đăng ký hay xác nhận đều chạy query
`dieu_kien_tien_quyet` + `LATERAL ket_qua_hoc_tap` trên Shared DB. Trong mùa
đăng ký, cùng một sinh viên bị hỏi lại rất nhiều lần nên Shared DB quá tải.

Cách xử lý hiện tại:

- **Cache read-model trong Evaluate** (`prerequisiteCache.js`):
  - Catalog quy tắc tiên quyết: TTL `PREREQ_CATALOG_TTL_SEC` (mặc định 300s).
  - Điểm của từng SV: TTL `PREREQ_STUDENT_TTL_SEC` (mặc định 60s).
  - L1 RAM trong process + L2 Redis dùng chung giữa nhiều instance.
  - Single-flight: nhiều request cùng miss một key chỉ chạy **một** query DB.
  - Bulkhead `PREREQ_CACHE_LOAD_CONCURRENCY` giới hạn số query Shared DB đồng
    thời khi cache còn lạnh, tránh đè sập pool.
- **Invalidate tức thì khi chấm điểm**: `saveGrade` gọi `invalidateStudent`,
  xóa L1 + L2 của SV đó. Các instance khác tự hết hạn L1 trong TTL ngắn.
- **`confirm-all` dùng một lần `check-batch`** thay vì N lần check tuần tự.
- **Gateway cache catalog**: đợt đăng ký (`PERIOD_CACHE_TTL_SEC`) và danh mục
  môn (`COURSES_CACHE_TTL_SEC`) trong Redis; chế độ `sync`/`dual` chỉ ghi lại
  read-model `my-classes` tối đa mỗi `MY_CLASSES_SYNC_TTL_SEC` giây.
- **Index covering** `idx_kq_sv_mon_cover` trên `ket_qua_hoc_tap(ma_sv, ma_mon)`
  giúp truy vấn điểm dùng index-only scan (migration `003_prereq_read_index.sql`).
- **Fail-safe**: Shared DB lỗi thì dùng bản cache cũ tối đa
  `PREREQ_CACHE_STALE_IF_ERROR_SEC` giây để mùa đăng ký không sập; quá hạn đó
  vẫn fail-closed. Redis lỗi chỉ làm mất L2, logic vẫn chạy qua L1/DB.

Khi cần kiểm tra logic trực tiếp với DB, đặt `PREREQ_CACHE_ENABLED=false`.
Trạng thái cache được trả trong `GET /health` của Evaluate
(`prerequisiteCache`).

### Chống oversell và nghẽn DB

- Redis Lua giữ/hoàn slot nguyên tử (`slot:avail:*`, `slot:holders:*`).
- Gateway chặn sớm `CLASS_FULL` nếu bộ đếm Redis bằng 0.
- Node dùng `UPDATE ... WHERE si_so_con_lai > 0 AND si_so_da_dang_ky < si_so_toi_da`.
- Unique index `uq_dang_ky_active_sv_lop` chặn double-submit.
- Trigger `trg_lop_slot_bounds` từ chối sĩ số vượt biên hoặc âm.
- Trigger `trg_lop_a_derive_slots` tự tính `si_so_con_lai` từ
  `si_so_toi_da - si_so_da_dang_ky`.
- Hold `PENDING` quá `HOLD_TTL_MINUTES` bị job nền hủy bằng compare-and-set,
  hoàn slot DB/Redis; đăng ký lại không bị unique index chặn.
- Redis lỗi → fail-open; DB vẫn là chốt chặn cuối.

Chi tiết: [`CHONG_OVERSALE.md`](./CHONG_OVERSALE.md) và
[`CHONG_LOST_UPDATE_DEADLOCK.md`](./CHONG_LOST_UPDATE_DEADLOCK.md).

### Chống treo khi Node sập

- Mọi lời gọi Node/Evaluate có timeout + circuit breaker + bulkhead.
- Đọc danh sách lớp: partial + header `X-Degraded-Nodes`.
- Ghi (đăng ký/xác nhận): **không còn hard-fail** khi một node không trả danh
  sách đã đăng ký. Gateway lấy phần thiếu từ read-model `dang_ky_hoc_phan` trên
  Shared DB; Node đích vẫn là chốt chặn cuối (trùng lịch/trùng môn/sĩ số được
  kiểm tra bằng transaction + `UPDATE ... WHERE si_so_con_lai > 0`).
- `/api/health/live` tách khỏi `/api/health` để load balancer không giết Gateway
  chỉ vì một Node sập.

Chi tiết: [`CHONG_NODE_SAP.md`](./CHONG_NODE_SAP.md).

### Chống process crash và cascading failure

- `shared/runtime.js`: process guard, HTTP safety, error handler, deadline, probe.
- Outbox publisher luôn reschedule trong `finally`, không nuốt lỗi.
- Supervisors (`concurrently`) restart process thoát mã 1.
- Bulkhead giới hạn lời gọi đồng thời tới mỗi service.

Chi tiết: [`CHONG_CRASH_CASCADING.md`](./CHONG_CRASH_CASCADING.md).

## 9. API quan trọng

Các endpoint dưới đây gọi qua `http://localhost:3000`. Endpoint nghiệp vụ yêu
cầu đăng nhập, trừ khi nêu khác. Client gửi token của tab qua
`Authorization: Bearer <token>`; không có header thì Gateway fallback cookie
session.

| Method | Endpoint | Mô tả |
|---|---|---|
| `POST` | `/api/login` | Đăng nhập `{ "username", "password" }`; trả `token` + `user` |
| `POST` | `/api/logout` | Đăng xuất tab hiện tại (xóa token; không phá tab khác) |
| `GET` | `/api/me` | Tài khoản hiện tại |
| `GET` | `/api/accounts` | Danh sách tài khoản (ADMIN) |
| `GET` | `/api/khoa` | Danh sách khoa |
| `GET` | `/api/health` | Readiness: DB, Node, Evaluate, Redis, breaker |
| `GET` | `/api/health/live` | Liveness Gateway |
| `GET` | `/api/registration/periods` | Đợt đăng ký |
| `GET` | `/api/registration/courses` | Môn học; `?ma_khoa=CNTT` |
| `GET` | `/api/registration/classes` | Lớp đang mở từ 3 Node |
| `GET` | `/api/registration/prerequisites` | Trạng thái tiên quyết cho UI |
| `GET` | `/api/registration/my-classes` | Lớp đang giữ còn hạn / đã xác nhận |
| `POST` | `/api/registration/register` | Giữ chỗ 5 phút; `{ "ma_lop": "..." }`. Khi node quá tải trả `202` kèm `statusUrl` |
| `GET` | `/api/registration/requests/:requestId` | Trạng thái yêu cầu xếp hàng (`QUEUED`/`PROCESSING`/`SUCCEEDED`/`FAILED`); chỉ của chính sinh viên |
| `POST` | `/api/registration/confirm-all` | Xác nhận hold còn hạn; hold quá hạn bị hủy |
| `POST` | `/api/registration/cancel` | Hủy lớp; `{ "ma_lop": "..." }` |
| `GET` | `/api/grades` | Sinh viên đã xác nhận (GIANG_VIEN) |
| `GET` | `/api/grades/:ma_sv/prerequisite-courses` | Môn tiên quyết của SV (GIANG_VIEN) |
| `POST` | `/api/grades` | Lưu/sửa điểm (GIANG_VIEN) |

Node cũng expose `/health`, `/health/live` và các API `/api/registration/*`
tương ứng; Evaluate và Sync expose API nội bộ/health riêng. Xem
[`README.md`](./README.md#9-api) để có bảng đầy đủ.

## 10. Dữ liệu demo và xử lý sự cố

`seed.js` tạo tài khoản demo `sv001`, `sv002`, `sv003`, `gv001`, `admin`;
mật khẩu seed ban đầu là `123456`. Chỉ dùng ở môi trường phát triển.

| Hiện tượng | Kiểm tra |
|---|---|
| Không đăng nhập được | Shared DB, trạng thái tài khoản, thông tin đăng nhập |
| Bị đưa về trang đăng nhập sau restart Gateway | Session cookie lưu trong bộ nhớ process; token theo tab vẫn dùng được đến khi hết hạn | Đăng nhập lại nếu cookie là nguồn xác thực duy nhất |
| Một khoa không tải lớp | `GET /api/health`, tiến trình Node, `NODE_NAME`, URL nội bộ, port |
| Đăng ký trả `503 NODE_UNAVAILABLE` | Một Node không phản hồi; xem `nodes` trong `/api/health` |
| Đăng ký trả `400 PREREQUISITE_NOT_MET` | Chưa đạt tiên quyết/song hành sai kỳ; xem `MON_TIEN_QUYET.md` |
| Xác nhận trả `409 HOLD_EXPIRED` | Hold đã quá `HOLD_TTL_MINUTES`; đăng ký lại nếu còn chỗ |
| `429 ACCOUNT_BUSY` | Tab/trình duyệt khác đang ghi cùng tài khoản |
| `503 SERVICE_BUSY` / `OVERLOADED` | Bulkhead/admission; kiểm tra `breakers`, `inflight` |
| Không đồng bộ NeonDB | `GET :3005/health`, consumer group, `processed_event`, outbox |
| Event hỏng chặn partition | `GET :3005/dlq/stats`, topic `<topic>.dlq`, bảng `dead_letter_event` |
| Shared DB lệch Node DB | `npm run audit:drift`, rồi `npm run backfill:shared -- --dry-run` |
| Outbox phình to | `npm run cleanup:outbox -- --dry-run`, `OUTBOX_RETENTION_DAYS` |
| Outbox luôn `PENDING` | `KAFKA_*`, `ca.pem`, log `[Outbox]`, `GET :3001/health` |
| Không có event Kafka | `KAFKA_BOOTSTRAP_SERVERS`, `KAFKA_SASL_MECHANISM`, `KAFKA_CA_CERT_PATH` |
| Muốn tắt đồng bộ bất đồng bộ | Đặt `SHARED_SYNC_MODE=sync` để Gateway ghi trực tiếp Shared DB |

Khi Redis sập, đăng ký vẫn chạy nhưng tải lên Neon tăng và khóa 2 tab có thể
không hiệu lực (DB vẫn chặn oversell/trùng lớp).

## Failover cụm node — node sập vẫn đăng ký được

Mỗi khoa có thể có nhiều endpoint theo thứ tự ưu tiên. Gateway thử lần lượt,
endpoint đầu thành công thì dừng, không gọi các endpoint sau:

```env
NODE_CNTT_URLS_INTERNAL=http://10.0.1.11:3001,http://10.0.1.12:3001
NODE_KT_URLS_INTERNAL=http://10.0.2.11:3002
NODE_CK_URLS_INTERNAL=http://10.0.3.11:3003
```

Chạy instance dự phòng (cùng `NODE_NAME`, cùng Node DB, chỉ khác `PORT`):

```bash
npm run migrate:reg         # BẮT BUỘC 1 lần cho mỗi Node DB (kể cả standby)
npm run start:cntt          # leader: chạy job nền
npm run start:cntt-standby  # phụ: BACKGROUND_JOBS_ENABLED=false
```

`migrate:reg` tạo bảng `idempotency_record` (`005_idempotency.sql`). Nếu chưa
chạy, middleware tự fail-open nhưng POST timeout/5xx sẽ không replay được.

### Các tình huống node sập

| Tình huống | Hành vi |
|---|---|
| Node đích chết hẳn, có standby | POST tự sang endpoint phụ (cùng Node DB) |
| Node đích treo / timeout / 5xx | Gateway sinh `x-idempotency-key`, retry sang phụ; node trả response cũ |
| Một khoa khác sập | Không chặn đăng ký; danh sách đã đăng ký lấy từ read-model `dang_ky_hoc_phan` |
| Evaluate sập | Vẫn fail-closed (không xác minh được tiên quyết) |

Gateway gắn header `X-Degraded-Nodes` khi có node không phản hồi.

Quy tắc chuyển mạch chi tiết:

- `GET/HEAD`: chuyển endpoint khác khi timeout, 5xx hoặc breaker mở.
- `POST`: chuyển endpoint khác khi node chết hẳn (connection refused/DNS),
  breaker mở, **hoặc** khi có idempotency key (timeout/5xx) — record được lưu
  trong Node DB nên chính/phụ dùng chung, không ghi trùng.
- Dùng `GET /health/ready` làm readiness cho LB node; endpoint này chỉ probe
  đúng DB của `NODE_NAME` hiện tại. `/api/health/live` của Gateway giữ nguyên.

> Failover ở trên chỉ cứu trường hợp **process node chết/treo**. Nếu mất Node DB
> thì phải promote replica ở tầng hạ tầng; ứng dụng không tự promote được.

## 11. Bốn cơ chế xử lý sự cố — đã hoàn thiện

| # | Cơ chế | Triển khai | Mặc định |
|---|---|---|---|
| 1 | Load balancing active-active | `auth-service/lib/nodeClient.js` | **BẬT** |
| 2 | Health check + failover | `/health/live`, `/health/ready`, breaker, standby scripts | **BẬT** |
| 3 | Message queue | `registrationQueue.js`, `003_registration_request.sql`, `registrationRequestWorker.js` | Gateway BẬT, worker chuyên trách TẮT |
| 4 | Database replication | [`infra/db-ha/`](./infra/db-ha/README.md) | Cấu hình/runbook, cần DBA thực thi |

> Bảng `dot_dang_ky` và API `/api/registration/periods` vẫn giữ nguyên như
> phiên bản gốc (chỉ để hiển thị đợt). **Không còn gate chặn đăng ký theo đợt.**

### 1. Load balancing active-active

Khi một khoa có nhiều endpoint cùng `NODE_NAME`/cùng Node DB, `nodeClient`
chọn endpoint có `inFlight` thấp nhất; breaker `OPEN` bị đẩy xuống cuối để
fail-fast rồi chuyển tiếp. Chỉ áp dụng cho request retry-safe (GET/HEAD hoặc
POST đã có `x-idempotency-key`). Tắt bằng `NODE_CLIENT_BALANCED=false` để quay
lại failover thuần theo thứ tự khai báo.

### 2. Health check + failover

Xem mục "Failover cụm node" ở trên. Điểm mấu chốt: node phụ phải **cùng
`NODE_NAME`, cùng Node DB, chỉ khác `PORT`**; tuyệt đối không trỏ sang Node DB
của khoa khác. POST timeout/5xx chỉ retry khi có idempotency key.

### 3. Message queue

Shared DB `registration_request` là nguồn sự thật; Kafka chỉ là tín hiệu đánh
thức (optional, lazy-load — không cài `kafkajs` vẫn chạy). Khi node trả
`SERVICE_BUSY`/`5xx`/timeout, Gateway lưu yêu cầu với **chung idempotency key**,
trả `202 { queued, requestId, statusUrl }`. Frontend poll statusUrl tối đa 30
giây rồi tải lại dữ liệu.

```powershell
npm start                 # đã gồm 1 worker chuyên trách
npm run start:reg-queue   # chỉ dùng khi tách riêng worker ra khỏi npm start
```

Worker claim bằng `FOR UPDATE SKIP LOCKED`, xử lý tuần tự (`BATCH_SIZE=1`),
retry exponential (`MAX_ATTEMPTS=20`) rồi chuyển `FAILED`. Dù worker retry,
Node DB vẫn chặn trùng/ghi vượt sĩ số. Chưa chạy `migrate:shared` thì worker
tự dừng và in hướng dẫn thay vì log lỗi liên tục. Không chạy thêm
`start:reg-queue` khi đã dùng `npm start`, và không bật
`REGISTRATION_QUEUE_WORKER_ENABLED=true` trong node nếu worker chuyên trách
đang chạy.

### 4. Database replication

App-level failover **không cứu được mất Node DB**. Runbook primary/replica,
PgBouncer, fencing chống split-brain và script promote/check nằm trong
[`infra/db-ha/README.md`](./infra/db-ha/README.md). Cần DBA/hạ tầng thực thi;
code app chỉ chuẩn bị URL ổn định và không tự promote.

### 5. Mở rộng khi một node quá tải

**Có thể chia tải, nhưng chỉ trong cùng khoa.** Không gửi lớp CNTT sang node
KT/CK vì mỗi khoa có Node DB riêng; node khác không có dữ liệu lớp đó.

Hệ thống đã có sẵn 3 lớp chịu tải:

1. Gateway chặn sớm: `REGISTER_MAX_INFLIGHT`, `NODE_CLIENT_MAX_INFLIGHT`.
2. nodeClient chọn endpoint **ít request đang bay nhất** trong cùng khoa.
3. Khi node trả `SERVICE_BUSY`/5xx/timeout → Gateway xếp hàng, trả `202`; worker
   xử lý sau (`REGISTRATION_QUEUE_BATCH_SIZE=1` để giữ thứ tự).

**Thêm process cho cùng khoa** (cùng `NODE_NAME`, cùng Node DB, khác `PORT`,
tắt job nền):

```powershell
npm run start:cntt-extra   # CNTT :3021
npm run start:kt-extra     # KT   :3022
npm run start:ck-extra     # CK   :3023
npm run start:extra        # cả 3
```

Rồi khai báo endpoint mới vào `.env` (thứ tự: chính, phụ, extra):

```env
NODE_CNTT_URLS_INTERNAL=http://localhost:3001,http://localhost:3011,http://localhost:3021
```

`nodeClient` tự phân tải theo `inFlight`; không cần sửa code. Có thể thêm nhiều
process nữa miễn dùng cổng khác và khai báo URL.

**Nếu Node DB mới là nút thắt** thì thêm process không giúp gì. Lúc đó cần:
PgBouncer (đã có cấu hình trong `infra/db-ha/`), read replica cho các truy vấn
đọc (`*_ro`), tăng `PG_POOL_MAX` có kiểm soát, và cân nhắc phân vùng bảng.
Hiện code **chưa tự route GET sang replica** — đây là việc cần làm tiếp nếu
tỷ lệ đọc cao.

## 12. Báo cáo kiểm chứng

Ngày chạy: **2026-11-21**. Phạm vi: unit test + runtime trên cụm local kết nối
Neon. Kết quả dưới đây là kết quả thực tế đã chạy, không phải giả định.

### 12.1. Unit test

| Lệnh | Mục tiêu test | Kết quả |
|---|---|---|
| `npm run test:auth` | Timeout, circuit breaker, bulkhead, failover, load balancing, queue | **19/19** |
| `npm run test:reg` | Retry deadlock, idempotency replay, worker claim, backoff | **12/12** |
| `npm run test:sync` | Map event `COURSE_*` sang read-model | **6/6** |
| `npm run test:evaluate` | Điều kiện tiên quyết, batch, điểm số | **12/12** |
| `npm run test:runtime` | `asyncHandler`, error handler, probe timeout, process guard | **12/12** |

**Tổng: 61/61 pass.** `npm run verify:failover` (15 test trong `nodeClient.test.js`)
cũng pass, bao gồm ca “chọn endpoint đang có ít request đang bay nhất”.

> Dòng log `❌ Thiếu NODE_CNTT_URL...` trong `test:reg` là ca cố tình giả lập
> thiếu env, không phải test fail.

### 12.2. Runtime — khởi động và readiness

**Mục tiêu:** một lệnh `npm start` dựng đủ cụm, mỗi node phụ phải cùng
`NODE_NAME` với node chính và tự trả `200` khi DB của khoa đó dùng được.

```powershell
npm start
Invoke-RestMethod http://localhost:3000/api/health/live
Invoke-RestMethod http://localhost:3011/health/ready
Invoke-RestMethod http://localhost:3012/health/ready
Invoke-RestMethod http://localhost:3013/health/ready
```

| Endpoint | `node` | `db` | HTTP |
|---|---|---|---|
| `:3001/health/ready` | CNTT | `ok` | 200 |
| `:3011/health/ready` | CNTT | `ok` | 200 |
| `:3002/health/ready` | KT | `ok` | 200 |
| `:3012/health/ready` | KT | `ok` | 200 |
| `:3003/health/ready` | CK | `ok` | 200 |
| `:3013/health/ready` | CK | `ok` | 200 |

**Sự cố đã gặp và xử lý:** ban đầu `:3012` trả
`503 { db: "timeout" }` dù `:3002` vẫn `ok`. Cả hai dùng chung `NODE_KT_URL`
nên không phải sai cấu hình — nguyên nhân là pool mới của process phụ cần
TCP/TLS + đánh thức Neon, vượt ngưỡng `1500ms`. Đã tăng
`HEALTH_PROBE_TIMEOUT_MS=5000` trong `.env`; sau restart cả 6 node lên `ok`.

### 12.3. Runtime — load balancing active-active

**Mục tiêu:** chứng minh request được chia giữa node chính và node phụ **cùng
khoa**, không dồn hết vào node chính và không đẩy sang khoa khác.

**Cách test:** đăng nhập `sv001`/`sv002`/`sv003`, bắn **12 request đồng thời**
mỗi khoa tới `/api/registration/classes?ma_khoa=...`, sau đó đếm log theo prefix
của `concurrently` (`[3] [x]` = node chính, `[4] [x]` = node phụ).

| Khoa | Node chính | Node phụ | Tổng |
|---|---|---|---|
| CNTT | `:3001` = **10** | `:3011` = **2** | 12 |
| KT | `:3002` = **9** | `:3012` = **3** | 12 |
| CK | `:3003` = **7** | `:3013` = **5** | 12 |

36/36 request trả về thành công.

> Lưu ý: nếu bắn request **tuần tự**, node chính luôn rảnh hơn hoặc bằng phụ
> nên phụ nhận 0 request. Phải tạo đồng thời thì least-inflight mới phát huy
> tác dụng. Đây là hành vi đúng của thuật toán, không phải lỗi.

### 12.4. Runtime — failover khi node chính sập

**Mục tiêu:** sinh viên vẫn đăng ký được khi process node chính chết, trong
khoảng thời gian supervisor chưa kịp dựng lại.

**Cách test:** `Stop-Process` node server của `:3001`, `:3002`, `:3003` lần
lượt; ngay lập tức gửi 8 request tới khoa tương ứng.

| Khoa | HTTP ok/fail | Log node chính | Log node phụ | Cổng chính lên lại |
|---|---|---|---|---|
| CNTT | **8/0** | 0 | `:3011` = **8** | có |
| KT | **8/0** | 0 | `:3012` = **8** | có |
| CK | **8/0** | 0 | `:3013` = **8** | có |

Sau failover, `/api/health` cho thấy breaker tách riêng:
`node:CNTT:0/1`, `node:KT:0/1`, `node:CK:0/1`. Breaker của endpoint chết mở,
endpoint phụ vẫn `CLOSED`.

### 12.5. Runtime — idempotency, queue và đăng ký thật

| Mục tiêu | Cách test | Kết quả |
|---|---|---|
| Replay POST an toàn | Gọi `POST /api/registration/register` trực tiếp node, cùng `x-idempotency-key` + cùng body 2 lần | Lần 2 HTTP 200 kèm `X-Idempotent-Replay: true` |
| Chặn dùng lại key sai mục đích | Giữ key cũ nhưng đổi `ma_lop` | `409 IDEMPOTENCY_CONFLICT` |
| Timeout nhưng không ghi trùng | Lần đầu bị cắt ở request deadline 20s, retry cùng key | Server vẫn lưu record; retry replay đúng response cũ, không tạo bản ghi mới |
| Luồng sinh viên thật | Đăng nhập `sv002`, POST `/api/registration/register` với `L-KT301-01` qua Gateway | `200`, trạng thái `PENDING`, có `han_giu_cho` (~9,3s) |
| Queue worker | Kiểm tra process + endpoint tra cứu | `queueWorker.js` đang chạy; `GET /api/registration/requests/<id lạ>` trả `404` đúng |
| Lỗi phát hiện khi đọc log | `TypeError: release is not a function` làm node crash, supervisor phải restart | Đã sửa trong `middleware/idempotency.js`: chỉ resolve gate 1 lần dù Express emit cả `finish` lẫn `close`. `node --check` sạch, `test:reg` **12/12**. Đã bật lại `npm start` để kiểm chứng runtime: bắn 1 POST cùng key và 4 request đồng thời → **4/4 HTTP 200**, `X-Idempotent-Replay: true`, **0 dòng crash**, `:3001` vẫn listen. Sau đó đã tắt cụm |

### 12.6. Phạm vi chưa test

- Node mở rộng `:3021/:3022/:3023` (`npm run start:extra`): script đã có và
  kiểm tra cấu hình hợp lệ, nhưng chưa nối URL vào `.env` nên chưa nằm trong
  đợt đo load balancing này. Muốn test thì thêm cổng vào `NODE_*_URLS_INTERNAL`
  rồi chạy lại mục 12.3.
- Promote replica / PgBouncer trong `infra/db-ha/`: chỉ là runbook hạ tầng, cần
  DBA thực thi trên môi trường có replica thật.

**Kết luận:** 4 cơ chế chịu lỗi (load balancing, health check/failover, message
queue, database replication ở mức cấu hình/runbook) đã được kiểm chứng ở mức
unit + runtime. Trong quá trình test đã phát hiện và sửa 1 lỗi crash ở
idempotency middleware (xem 12.5), sau đó **đã chạy lại runtime để xác nhận**
không còn uncaught exception. Unit test cuối cùng: `test:auth` **19/19**,
`test:reg` **12/12** (tổng bộ 61/61 vẫn giữ nguyên). Cụm đang ở trạng thái
**đã dừng**; chỉ cần `npm start` là chạy lại đầy đủ 10 process.

## 13. Lịch sử thay đổi (2026-11-21)

| # | Thay đổi | File / đối tượng |
|---|---|---|
| 1 | **Gỡ hoàn toàn chia đợt đăng ký**: bỏ middleware gate, bỏ rule cohort, bỏ biến `REGISTRATION_WINDOW_*`, bỏ migration cohort khỏi danh sách chạy | Xóa `auth-service/lib/registrationWindow.js`, `auth-service/tests/registrationWindow.test.js`, `sync-service/migrations/002_registration_cohort.sql`; sửa `auth-service/server.js`, `auth-service/controllers/authController.js`, `sync-service/migrate.js`, `.env.example`, `db.txt`, README |
| 2 | Giữ nguyên bảng `dot_dang_ky`, seed và `GET /api/registration/periods` chỉ để hiển thị — **không còn chặn đăng ký** | Không đổi |
| 3 | **Một lệnh `npm start` chạy toàn bộ 10 process**: thêm node phụ `3011/3012/3013` và worker vào supervisor; thêm `start:core` (7 process, không standby) | `package.json`, `.env`, `.env.example`, README mục 7 |
| 4 | Thêm script mở rộng `start:cntt-extra` / `kt-extra` / `ck-extra` / `start:extra` cho cổng `3021–3023` (cùng `NODE_NAME`, cùng Node DB, khác `PORT`) | `package.json`, README mục 11.5 |
| 5 | Gateway và worker chấp nhận cả biến mới `NODE_*_URLS_INTERNAL` lẫn biến cũ `NODE_*_URL_INTERNAL` | `auth-service/server.js`, `registration-service/services/registrationRequestWorker.js` |
| 6 | Tăng `HEALTH_PROBE_TIMEOUT_MS` từ `1500` lên `5000` ms để node phụ kịp làm nóng kết nối Neon | `.env`, `.env.example`, README mục 5 và 12.2 |
| 7 | Sửa crash `TypeError: release is not a function` khi Express emit cả `finish` lẫn `close`: chỉ resolve gate idempotency đúng 1 lần | `registration-service/middleware/idempotency.js`, README mục 12.5 |
| 8 | Bổ sung báo cáo kiểm chứng runtime (readiness, load balancing, failover, idempotency, queue) và lịch sử thay đổi | `README_PROJECT.md` mục 12, mục 13 |

**Trạng thái:** các thay đổi trên đã được commit và push lên nhánh `theanh`
(`git push origin theanh`). Nhánh `main` trên remote chưa nhận thay đổi này vì có
2 commit mới từ đồng nghiệp; nếu cần push `main`, phải rebase/gộp trước (xem phân
tích xung đột tại `auth-service/server.js`). Migration vẫn phải chạy 1 lần trước
khi start (`npm run migrate:shared`, `npm run migrate:reg`).
