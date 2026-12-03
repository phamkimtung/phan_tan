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
| `docker/Dockerfile` | Multi-service image (non-root `node`, vá gói Alpine, gỡ `npm/yarn`) |
| `docker-compose.yml` / `docker-compose.test.yml` | Stack Docker dùng cloud và stack test tự chứa cục bộ |
| `deploy/` | Script & Compose triển khai lên VM (`setup-vm.sh`, `remote-deploy.sh`, `deploy.sh`, `smoke-test.sh`, `docker-compose.deploy.yml`) |
| `.github/workflows/` | GitHub Actions: `ci-cd.yml` (Staging tự động) và `deploy-production.yml` (Production duyệt tay) |
| `.gitlab-ci.yml`, `Jenkinsfile` | Pipeline tương đương cho GitLab CI và Jenkins (dùng đối chiếu/so sánh) |
| `docs/devops/` | Bộ tài liệu DevOps: tổng kết, lý thuyết CI/CD, hướng dẫn triển khai Azure VM, kịch bản demo |
| `loadtest/` | Kịch bản kiểm thử chịu tải bằng Locust |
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
| `HEALTH_PROBE_TIMEOUT_MS` | Hạn mỗi probe health; mặc định `1500` |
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

   `migrate:reg` áp dụng `002_concurrency_safety.sql`,
   `003_lost_update_deadlock.sql`, `004_hold_expiry.sql` và
   `005_outbox_cleanup_index.sql` trên cả 3 Node. Nếu
   phát hiện đăng ký trùng, chạy `npm run audit:slots`, `npm run fix:slots`
   (dry-run), `npm run fix:slots:apply` rồi `npm run migrate:reg` lại. Migration
   004 backfill `han_giu_cho` cho PENDING cũ và thêm trigger/index cho job hủy
   giữ chỗ quá hạn.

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

Mở `http://localhost:3000`. `npm start` chạy 6 tiến trình: Gateway, Evaluate,
Sync và 3 Node. `concurrently` tự khởi động lại process thoát bất thường sau
~1 giây (`--restart-tries -1 --restart-after 1000`) và **không** dùng
`--kill-others`.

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
| `npm start` | Gateway + Evaluate + Sync + 3 Node, tự restart |
| `npm run start:auth` | Gateway (3000) |
| `npm run start:evaluate` | Evaluate (3004) |
| `npm run start:sync` | Sync (3005) |
| `npm run start:reg` | Cả 3 Node |
| `npm run start:cntt` / `start:kt` / `start:ck` | Một Node |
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

### 7.1. Chạy bằng Docker

Hai stack tách biệt:

| Stack | File compose | Hạ tầng | Cổng Gateway |
|---|---|---|---|
| Chính | `docker-compose.yml` | Cloud trong `.env` (Neon/Upstash/Aiven) | `3000` |
| Test | `docker-compose.test.yml` | Postgres/Redis/Kafka local | `13000` |

```powershell
# Stack chính (đọc .env thật)
docker compose up -d --build
docker compose ps
docker compose logs -f auth
docker compose down

# Stack test tự chứa
docker compose -f docker-compose.test.yml up --build -d
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-integration.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-node-crash.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-distributed.ps1
docker compose -f docker-compose.test.yml down -v
```

Image dùng chung `docker/Dockerfile` (một image, 6 process). `docker-compose.test.yml`
có thêm `kafka-init` tạo sẵn topic + DLQ trước khi start Node/Sync, tránh race
`This server does not host this topic-partition`. Kết quả kiểm chứng trên stack
sạch: **13/13** test tích hợp, **18/18** test sập node, **42/42** test chứng
minh tính phân tán. Chi tiết: [DOCKER_TEST.md](DOCKER_TEST.md).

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
- Ghi (đăng ký/xác nhận): fail-closed nếu thiếu dữ liệu Node.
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
| `POST` | `/api/registration/register` | Giữ chỗ 5 phút; `{ "ma_lop": "..." }` |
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

Khi một Node sập, đọc dữ liệu vẫn partial nhưng ghi vào Node đó bị chặn. Khi
Evaluate sập, đăng ký bị chặn (fail-closed) vì không xác minh được tiên quyết.
Khi Redis sập, đăng ký vẫn chạy nhưng tải lên Neon tăng và khóa 2 tab có thể
không hiệu lực (DB vẫn chặn oversell/trùng lớp).

## 11. CI/CD và triển khai lên VM (DevOps)

Dự án triển khai CI/CD bằng **GitHub Actions** → **GitHub Container Registry (`ghcr.io`)** → **Azure VM (Ubuntu + Docker Compose)**:

- **Staging (`:8080`, Continuous Deployment):** tự động chạy qua [`.github/workflows/ci-cd.yml`](./.github/workflows/ci-cd.yml) khi push lên `main` (`Build → Test & Scan song song → Push image → Deploy staging`). Pull Request chỉ chạy `Build + Test + Scan`.
- **Production (`:80`, Continuous Delivery):** triển khai có kiểm soát qua [`.github/workflows/deploy-production.yml`](./.github/workflows/deploy-production.yml) (bấm **Run workflow**, nhập tag `sha-xxxxxxx` đã qua staging và xác nhận `DEPLOY`), dùng lại đúng image đã build.
- **Tự động rollback & kiểm tra sau deploy:** `deploy/deploy.sh` chờ đủ 6 container đạt `healthy` và tự rollback về `.previous_image` nếu lỗi; `deploy/smoke-test.sh` kiểm tra `/api/health/live` và `/login.html` từ Internet.
- **Đối chiếu công cụ:** có kèm [`.gitlab-ci.yml`](./.gitlab-ci.yml) và [`Jenkinsfile`](./Jenkinsfile) tương đương.

Chi tiết cấu hình, lý thuyết và kịch bản demo xem tại [`docs/devops/00-TONG-KET-DEVOPS.md`](./docs/devops/00-TONG-KET-DEVOPS.md).
