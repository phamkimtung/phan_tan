# XLink — Hệ thống đăng ký học phần phân tán

Hệ thống đăng ký tín chỉ theo kiến trúc **microservices, mỗi khoa một Node DB**:
**NeonDB (PostgreSQL)**, **Node.js/Express**, **Redis (Upstash)** và **Apache Kafka
(Aiven)**. PostgreSQL là nguồn sự thật cuối cùng; Redis chỉ là lớp giảm tải và
chống oversell; Kafka đồng bộ bất đồng bộ sang Shared DB.

Tài liệu này phản ánh đúng code và dữ liệu đang có trong repo. Các tài liệu đi sâu:

- [`CHONG_OVERSALE.md`](./CHONG_OVERSALE.md) — chống bán quá slot và nghẽn DB.
- [`CHONG_LOST_UPDATE_DEADLOCK.md`](./CHONG_LOST_UPDATE_DEADLOCK.md) — Lost Update, Deadlock, khóa 2 tab.
- [`CHONG_NODE_SAP.md`](./CHONG_NODE_SAP.md) — timeout, circuit breaker, fail-closed khi node sập.
- [`CHONG_CRASH_CASCADING.md`](./CHONG_CRASH_CASCADING.md) — process crash và sập dây chuyền.
- [`MON_TIEN_QUYET.md`](./MON_TIEN_QUYET.md) — điều kiện tiên quyết.
- [`KAFKA_SYNC.md`](./KAFKA_SYNC.md) — Outbox + Kafka + Sync Service.
- [`DOCKER_TEST.md`](./DOCKER_TEST.md) — stack Docker test cục bộ (không cần cloud).
- [`DEPLOY_TEST.md`](./DEPLOY_TEST.md) — mở tunnel test nhanh trên Internet.
- [`loadtest/README.md`](./loadtest/README.md) — kiểm thử chịu tải với Locust.
- [`docs/devops/00-TONG-KET-DEVOPS.md`](./docs/devops/00-TONG-KET-DEVOPS.md) — tổng kết CI/CD (GitHub Actions, GHCR, Azure VM, so sánh GitLab CI / Jenkins).
- [`README_PROJECT.md`](./README_PROJECT.md) — hướng dẫn kiến trúc/vận hành chi tiết.

---

## 1. Kiến trúc tổng quan

```text
Browser (HTML/CSS/JS thuần)
  │ HTTP + token phiên theo tab (Authorization: Bearer)
  │ (cookie session chỉ còn là dự phòng cho client cũ)
  ▼
auth-service / API Gateway (port 3000)
  ├── phục vụ frontend/
  ├── đăng nhập, token phiên theo tab, phân quyền ADMIN / GIANG_VIEN
  ├── aggregator lớp học từ 3 Node
  ├── kiểm tra điều kiện tiên quyết qua Evaluate Service
  └── router đăng ký / xác nhận / huỷ tới Node sở hữu lớp
        ├── registration-service CNTT (port 3001) ── Node DB CNTT
        ├── registration-service KT   (port 3002) ── Node DB KT
        └── registration-service CK   (port 3003) ── Node DB CK

evaluate-service (port 3004): chấm điểm + kiểm tra tiên quyết (Shared DB)
sync-service     (port 3005): Kafka consumer, ghi read-model sang Shared DB

Shared DB (NeonDB): tài khoản, sinh viên, khoa, môn học, đợt đăng ký,
                    điều kiện tiên quyết, kết quả học tập, read-model đăng ký
Kafka (Aiven)     : node-cntt-events, node-kt-events, node-ck-events
Redis (Upstash)   : bộ đếm slot, khóa theo tài khoản, cache đọc, cache tiên quyết, rate limit
```

**Nguyên tắc dữ liệu:**

- Đăng ký được ghi **tại Node DB** của khoa sở hữu lớp, trong transaction có
  điều kiện sĩ số và unique index.
- Mỗi thay đổi ghi kèm một `outbox_event` trong **cùng transaction**.
- Outbox Publisher đẩy event lên Kafka; Sync Service cập nhật read-model
  `dang_ky_hoc_phan` trên Shared DB (eventual consistency).
- Gateway **không chờ** Shared DB để trả kết quả đăng ký.
- Redis lỗi → hệ thống fail-open về DB; DB vẫn bảo đảm không oversell.

---

## 2. Cấu trúc thư mục thực tế

```text
lucky-wizard/
├── auth-service/                         # Gateway + xác thực + aggregator (3000)
│   ├── config/db.js                      # Pool Shared DB + 3 Node DB
│   ├── config/kafka_client.py            # Client Python phụ trợ (không dùng bởi Node)
│   ├── controllers/{authController,userController}.js
│   ├── lib/{guards,nodeClient,sessionToken}.js # rate limit/admission, breaker/bulkhead, token phiên
│   ├── middlewares/authMiddleware.js
│   ├── routes/{auth,users}.js
│   ├── tests/{nodeClient,sessionToken}.test.js
│   └── server.js
│
├── registration-service/                 # 3 tiến trình node (3001, 3002, 3003)
│   ├── config/{db,kafka}.js
│   ├── controllers/registrationController.js
│   ├── lib/{classCache,concurrency,holdPolicy,outboxPayload,slotCounter}.js
│   ├── middlewares/authHeader.js
│   ├── migrations/002_concurrency_safety.sql
│   ├── migrations/003_lost_update_deadlock.sql
│   ├── migrations/004_hold_expiry.sql
│   ├── migrations/005_outbox_cleanup_index.sql
│   ├── routes/registrationRoutes.js
│   ├── services/{holdExpiry,outboxCleanup,outboxPublisher,slotReconciler}.js
│   ├── tests/{concurrency,lock}.test.js
│   ├── init-db.js                        # Nạp dữ liệu mẫu theo NODE_NAME
│   ├── migrate.js                        # Chạy migration cho Node DB
│   └── server.js
│
├── evaluate-service/                     # Chấm điểm + tiên quyết (3004)
│   ├── config/db.js
│   ├── services/{gradeService,prerequisiteCache,prerequisiteService}.js
│   ├── tests/prerequisiteService.test.js
│   └── server.js
│
├── sync-service/                         # Kafka consumer -> Shared DB (3005)
│   ├── config/{db,env,kafka}.js
│   ├── migrations/{001_shared_sync,002_dlq,003_prereq_read_index}.sql
│   ├── services/{dlq,registrationProjection,syncConsumer}.js
│   ├── tests/
│   ├── migrate.js
│   ├── create-topics.js
│   └── server.js
│
├── shared/                               # Thư viện dùng chung
│   ├── redis.js                          # Client Redis, timeout, fail-open
│   ├── lock.js                           # Khóa phân tán SET NX PX + chờ ngắn
│   ├── runtime.js                        # process guard, HTTP safety, asyncHandler, probe
│   └── tests/
│
├── frontend/
│   ├── login.html
│   ├── dashboard.html
│   ├── registration.html                 # Bảng lớp mở + cột "Tiên quyết"
│   ├── schedule.html                     # Thời khóa biểu chỉ đọc
│   ├── css/style.css
│   └── js/{authClient,login,dashboard,tabSync}.js
│
├── docker/                               # Dockerfile runtime & SQL khởi tạo test local
│   ├── Dockerfile                        # 1 image chạy cả 6 process (non-root user `node`)
│   └── init-test-db/                     # Schema Postgres cho docker-compose.test.yml
├── deploy/                               # Triển khai lên VM (staging & production)
│   ├── docker-compose.deploy.yml         # Compose chạy từ image trên ghcr.io
│   ├── setup-vm.sh                       # Cài Docker, swap 2 GB, UFW cho VM Ubuntu
│   ├── remote-deploy.sh                  # Chạy trên CI runner: SSH, đẩy cấu hình & deploy
│   ├── deploy.sh                         # Chạy trên VM: pull, up, healthcheck, auto-rollback
│   └── smoke-test.sh                     # Kiểm tra /api/health/live và /login.html từ Internet
├── .github/workflows/                    # GitHub Actions CI/CD
│   ├── ci-cd.yml                         # Build -> Test & Scan -> Push ghcr.io -> Deploy Staging
│   └── deploy-production.yml             # Continuous Delivery: duyệt tay lên Production
├── docs/
│   ├── so-do-du-an.drawio                # Sơ đồ kiến trúc dự án
│   └── devops/                           # Tài liệu CI/CD (tổng kết, lý thuyết, triển khai, demo)
├── loadtest/                             # Kiểm thử chịu tải bằng Locust
├── scripts/                              # Audit / kiểm chứng / sửa dữ liệu
│   ├── audit-slots.js
│   ├── audit-concurrency-safety.js
│   ├── audit-prerequisites.js
│   ├── audit-drift.js                    # Đối soát Node DB ↔ Shared DB
│   ├── backfill-shared.js                # Backfill idempotent sang Shared DB
│   ├── cleanup-outbox.js                 # Dọn outbox SENT quá hạn
│   ├── replay-dlq.js                     # Phát lại event DLQ
│   ├── fix-slots.js
│   ├── verify-slot-lock.js
│   ├── verify-lock-safety.js
│   └── verify-tab-lock.js
│
├── backend/server.js                     # Forwarder tương thích: require auth-service
├── certs/ca.pem                          # CA Kafka Aiven (không commit)
├── docker-compose.yml                    # Stack Docker dùng DB/Redis/Kafka cloud
├── docker-compose.test.yml               # Stack Docker test tự chứa hoàn toàn local
├── .gitlab-ci.yml                        # Pipeline GitLab CI tương đương (so sánh)
├── Jenkinsfile                           # Pipeline Jenkins tương đương (so sánh)
├── db.txt                                # DDL Shared DB + 3 Node DB
├── seed.js                               # Dữ liệu nền Shared DB
├── kafka_client.py                       # Demo producer Python
├── package.json                          # Scripts điều phối toàn hệ thống
├── .env.example                          # Mẫu biến môi trường
└── README.md
```

> Không có thư mục `dang-ky-hoc-phan-backend/` hay `pha_tan/` trong repo hiện tại.
> Chứng chỉ Kafka nằm ở `certs/ca.pem`; `*.pem` đã nằm trong `.gitignore`.

---

## 3. Yêu cầu môi trường

- **Node.js >= 18** (khuyến nghị 20+; code dùng `fetch`, `AbortSignal.timeout`).
- **npm** đi kèm Node.js.
- **NeonDB**: 1 Shared DB + 3 Node DB (CNTT, KT, CK).
- **Redis (Upstash)**: URL `rediss://...` (TLS). Không bắt buộc để chạy, nhưng
  nên bật để có bộ đếm slot, cache và rate limit.
- **Kafka (Aiven)**: tùy chọn. Nếu chưa cấu hình, đặt `SHARED_SYNC_MODE=sync`.
- **Python 3.x**: chỉ cần nếu dùng `kafka_client.py` / `config/kafka_client.py`.

---

## 4. Cấu hình `.env`

Dùng **một file `.env` duy nhất ở thư mục gốc**:

```powershell
Copy-Item .env.example .env
```

Các nhóm biến quan trọng (xem đầy đủ trong `.env.example`):

| Nhóm | Biến chính | Ghi chú |
|---|---|---|
| Database | `SHARED_DB_URL`, `NODE_CNTT_URL`, `NODE_KT_URL`, `NODE_CK_URL` | 4 connection string Neon |
| Redis | `UPSTASH_REDIS_URL`, `REDIS_ENABLED`, `REDIS_CMD_TIMEOUT_MS` | Redis lỗi → fail-open về DB |
| Slot/cache | `SLOT_COUNTER_TTL_SEC`, `SLOT_RECONCILE_INTERVAL_MS`, `READ_CACHE_TTL_SEC`, `CLASS_META_TTL_SEC`, `PERIOD_CACHE_TTL_SEC`, `COURSES_CACHE_TTL_SEC` | TTL bộ đếm 6 giờ; cache đọc 2 giây; catalog Gateway 30–60 giây |
| Cache tiên quyết | `PREREQ_CACHE_ENABLED`, `PREREQ_CATALOG_TTL_SEC`, `PREREQ_STUDENT_TTL_SEC`, `PREREQ_CACHE_STALE_IF_ERROR_SEC`, `PREREQ_CACHE_MAX_ENTRIES`, `PREREQ_CACHE_LOAD_CONCURRENCY` | Evaluate cache catalog 300 giây, điểm SV 60 giây; invalidate khi chấm điểm; bulkhead 10 query |
| Giữ chỗ | `HOLD_TTL_MINUTES`, `HOLD_EXPIRY_ENABLED`, `HOLD_EXPIRY_SWEEP_INTERVAL_MS`, `HOLD_EXPIRY_BATCH_SIZE` | PENDING tự hủy sau 5 phút; quét mỗi 15 giây |
| Khóa | `STUDENT_LOCK_TTL_MS`, `STUDENT_LOCK_WAIT_MS`, `GATEWAY_LOCK_TTL_MS`, `GATEWAY_LOCK_WAIT_MS`, `LOCK_RETRY_MS` | Khóa Node và khóa Gateway |
| Node/Gateway | `NODE_READ_TIMEOUT_MS`, `NODE_WRITE_TIMEOUT_MS`, `EVALUATE_TIMEOUT_MS`, `PREREQUISITE_TIMEOUT_MS`, `GATEWAY_REQUEST_TIMEOUT_MS` | Timeout từng bước |
| Circuit breaker | `NODE_BREAKER_FAILURES`, `NODE_BREAKER_OPEN_MS`, `NODE_BREAKER_HALF_OPEN_MAX` | Mở mạch sau 5 lỗi, thử lại sau 10 giây |
| Chống quá tải | `REGISTER_RATE_LIMIT`, `WRITE_RATE_LIMIT`, `REGISTER_RATE_WINDOW_SEC`, `REGISTER_MAX_INFLIGHT` | 5 lần/10 giây; 200 request ghi đồng thời |
| Crash safety | `NODE_CLIENT_MAX_INFLIGHT`, `REQUEST_TIMEOUT_MS`, `SHUTDOWN_TIMEOUT_MS`, `HTTP_REQUEST_TIMEOUT_MS`, `HTTP_HEADERS_TIMEOUT_MS` | Bulkhead 32 lời gọi/service |
| DB pool | `PG_POOL_MAX`, `PG_POOL_MAX_SYNC`, `PG_CONNECT_TIMEOUT_MS`, `PG_IDLE_TIMEOUT_MS`, `PG_STATEMENT_TIMEOUT_MS`, `PG_QUERY_TIMEOUT_MS` | Mỗi process mở pool riêng; Sync mặc định 5 |
| DB locking | `DB_LOCK_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, `DEADLOCK_RETRY_MAX`, `DEADLOCK_RETRY_BASE_MS`, `DB_ADVISORY_LOCK` | Retry `40P01/40001/55P03` |
| Kafka | `KAFKA_BOOTSTRAP_SERVERS`, `KAFKA_USER`, `KAFKA_PASSWORD`, `KAFKA_SASL_MECHANISM`, `KAFKA_SSL`, `KAFKA_CA_CERT_PATH`, `KAFKA_TOPIC_PREFIX`, `KAFKA_CONSUMER_GROUP`, `KAFKA_CONSUMER_NAME`, `KAFKA_FROM_BEGINNING` | Topic `node-*-events` |
| Outbox/sync | `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_BATCH_SIZE`, `OUTBOX_CLEANUP_ENABLED`, `OUTBOX_RETENTION_DAYS`, `OUTBOX_CLEANUP_INTERVAL_MS`, `SHARED_SYNC_MODE`, `SYNC_SERVICE_PORT`, `SYNC_MAX_RETRIES`, `SYNC_RETRY_BASE_MS`, `SYNC_RESTART_DELAY_MS`, `KAFKA_DLQ_TOPIC_SUFFIX` | `kafka` / `sync` / `dual` |
| Ports | `AUTH_SERVICE_PORT`, `EVALUATE_SERVICE_PORT`, `SYNC_SERVICE_PORT` | Node dùng `PORT` do npm scripts gán |

Lưu ý:

- `NODE_CNTT_PORT`, `NODE_KT_PORT`, `NODE_CK_PORT` trong `.env.example` **không
  được các script npm đọc**. Script dùng `cross-env NODE_NAME=... PORT=300x`.
- `SHARED_SYNC_MODE` mặc định là `kafka` nếu có `KAFKA_BOOTSTRAP_SERVERS`,
  ngược lại là `sync`.
- Không commit connection string, mật khẩu hay `ca.pem` thật.

---

## 5. Khởi tạo database

### 5.1. Schema

Dùng [`db.txt`](./db.txt):

1. Phần **SHARED DB SCHEMA** → chạy trên Shared DB.
2. Phần **NODE KHOA SCHEMA** tương ứng → chạy trên từng Node DB
   (CNTT, KT, CK).

### 5.2. Migration

```powershell
npm install
npm install --prefix auth-service
npm install --prefix registration-service
npm install --prefix evaluate-service
npm install --prefix sync-service

# Read-model + bảng dedupe trên Shared DB
npm run migrate:shared

# Unique index + trigger chống oversell, version, ràng buộc sĩ số trên 3 Node DB
npm run migrate:reg
```

`migrate:reg` chạy lần lượt migration `002_concurrency_safety.sql`,
`003_lost_update_deadlock.sql` và `004_hold_expiry.sql` trên cả 3 Node. Cả ba
đều idempotent. Migration 004 backfill `han_giu_cho` cho PENDING cũ và thêm
trigger/index phục vụ job tự hủy giữ chỗ quá hạn.

Nếu migration báo có đăng ký trùng đang còn hiệu lực:

```powershell
npm run audit:slots       # chỉ đọc: trùng, oversell, lệch sĩ số
npm run fix:slots         # chạy thử, không ghi
npm run fix:slots:apply   # ghi thật: hủy bản trùng + tính lại sĩ số
npm run migrate:reg       # chạy lại migration
```

### 5.3. Dữ liệu mẫu

```powershell
npm run seed           # Shared DB: khoa, sinh viên, tài khoản, môn học, đợt đăng ký
npm run init:reg-db    # 3 Node DB: lớp, lịch học, giảng viên
npm run kafka:topics   # tạo topic Kafka nếu cluster chưa tự tạo
```

> Không chạy seed/init/fix trên dữ liệu thật khi chưa sao lưu và xác nhận.

---

## 6. Cài đặt và khởi chạy

Cài dependencies (nếu chưa làm ở bước trên), sau đó:

```powershell
npm start
```

`npm start` chạy **6 tiến trình**:

| Tiến trình | Port | Vai trò |
|---|---:|---|
| `auth-service` | 3000 | Gateway, xác thực token/session, aggregator, frontend |
| `registration-service` CNTT | 3001 | Node DB CNTT |
| `registration-service` KT | 3002 | Node DB KT |
| `registration-service` CK | 3003 | Node DB CK |
| `evaluate-service` | 3004 | Chấm điểm + tiên quyết |
| `sync-service` | 3005 | Kafka consumer → Shared DB |

Mở **<http://localhost:3000>**.

`concurrently` được cấu hình `--restart-tries -1 --restart-after 1000`: process
thoát bất thường sẽ được khởi động lại sau ~1 giây. Không dùng `--kill-others`,
nên một service chết không kéo các service khác xuống.

Chạy riêng từng nhóm:

```powershell
npm run start:reg       # cả 3 node
npm run start:cntt
npm run start:kt
npm run start:ck
npm run start:evaluate
npm run start:sync
npm run start:auth
```

Chạy chế độ watch khi phát triển:

```powershell
npm run dev          # cả 6 tiến trình với --watch
npm run dev:reg      # 3 node
npm run dev:auth
npm run dev:evaluate
npm run dev:sync
```

### 6.1. Chạy bằng Docker

Có 2 stack Docker độc lập:

| Stack | File | Hạ tầng | Dùng khi |
|---|---|---|---|
| **Chính** | `docker-compose.yml` | Neon / Upstash / Aiven (đọc `.env`) | Chạy bản thật, test qua Internet |
| **Test** | `docker-compose.test.yml` | Postgres + Redis + Kafka local | Test tích hợp, test sập node, không cần cloud |

**Stack chính (dùng `.env` cloud):**

```powershell
docker compose up -d --build      # lần đầu hoặc sau khi sửa code
docker compose ps                 # 6 container phải "healthy"
docker compose logs -f auth       # xem log Gateway
docker compose down               # dừng, giữ nguyên .env
```

Mở <http://localhost:3000>. Chỉ Gateway publish cổng ra host; Evaluate, 3 Node
và Sync chỉ nằm trong network `lucky-wizard`.

> Stack chính cần `certs/ca.pem` (CA của Aiven) khi `KAFKA_SSL=true`. File này
> **không commit** vì `.gitignore` chặn `*.pem`; đặt file vào `certs/` trước khi
> build, hoặc truyền PEM trực tiếp qua biến `KAFKA_CA_CERT`. Thư mục `certs/`
> có `.gitkeep` để clone mới vẫn build được image.

**Stack test tự chứa (không cần cloud):**

```powershell
docker compose -f docker-compose.test.yml up --build -d
docker compose -f docker-compose.test.yml ps
```

Stack test publish Gateway ở **13000** (không đụng stack chính ở 3000), kèm
Postgres `15432`, Redis `16379`, Kafka `9094`. Lần đầu build ~2-3 phút; container
`lw-test-kafka-init` tạo sẵn topic + DLQ rồi mới start các service, nên không
còn lỗi race `This server does not host this topic-partition`.

Chạy test tự động:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-integration.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-node-crash.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-distributed.ps1
```

Đã kiểm chứng trên stack sạch: **13/13** test tích hợp, **18/18** test sập node và
**42/42** test chứng minh tính phân tán PASS. Chi tiết kịch bản, port và
troubleshooting: [DOCKER_TEST.md](DOCKER_TEST.md).

> Mỗi cụm Kafka chỉ nên có **một** `sync-service` (cùng consumer group). Stack
> chính dùng Kafka cloud, stack test dùng Kafka local nên chạy song song vẫn an
> toàn; không scale `sync` thành nhiều replica trên cùng cụm.

---

## 7. Tài khoản demo

Mật khẩu seed ban đầu: **`123456`**.

| Tên đăng nhập | Vai trò | Ghi chú |
|---|---|---|
| `sv001` | `SINH_VIEN` | Thuộc CNTT |
| `sv002` | `SINH_VIEN` | Thuộc KT |
| `sv003` | `SINH_VIEN` | Thuộc CK |
| `gv001` | `GIANG_VIEN` | Chấm điểm / xem môn tiên quyết |
| `admin` | `ADMIN` | Xem danh sách tài khoản |

Chỉ dùng cho môi trường phát triển.

---

## 8. npm scripts

| Lệnh | Chức năng |
|---|---|
| `npm start` | Chạy Gateway + Evaluate + Sync + 3 Node (6 tiến trình, tự restart) |
| `npm run start:auth` | Gateway (3000) |
| `npm run start:evaluate` | Evaluate Service (3004) |
| `npm run start:sync` | Sync Service (3005) |
| `npm run start:reg` | Cả 3 Node (3001–3003) |
| `npm run start:cntt` / `start:kt` / `start:ck` | Chạy một Node |
| `npm run dev` | Toàn hệ thống ở chế độ `--watch` |
| `npm run dev:auth` / `dev:evaluate` / `dev:sync` / `dev:reg` | Watch từng nhóm |
| `npm run seed` | Nạp dữ liệu nền Shared DB |
| `npm run init:reg-db` | Nạp dữ liệu mẫu 3 Node DB |
| `npm run migrate:shared` | Migration read-model + `processed_event` + DLQ trên Shared DB |
| `npm run migrate:reg` | Migration 002 + 003 + 004 + 005 trên 3 Node DB |
| `npm run kafka:topics` | Tạo topic `node-*-events` và `<topic>.dlq` |
| `npm run audit:slots` | Audit trùng/oversell/lệch sĩ số (chỉ đọc) |
| `npm run audit:drift` | Đối soát Node DB ↔ Shared DB (chỉ đọc) |
| `npm run backfill:shared` | Backfill Node DB → Shared DB (idempotent, `--dry-run`) |
| `npm run cleanup:outbox` | Dọn outbox `SENT` quá hạn (mặc định 7 ngày) |
| `npm run replay:dlq` | Phát lại event DLQ về topic nguồn |
| `npm run audit:concurrency` | Audit cột `version`, trigger, cặp cột sĩ số (chỉ đọc) |
| `npm run audit:prereq` | Audit điều kiện tiên quyết và kết quả học tập thật (chỉ đọc) |
| `npm run fix:slots` | Chạy thử sửa dữ liệu slot |
| `npm run fix:slots:apply` | Ghi thật: hủy bản trùng, tính lại sĩ số |
| `npm run verify:slot` | Kiểm chứng bộ đếm slot Redis bằng request đồng thời |
| `npm run verify:locks` | Kiểm chứng Lost Update bằng transaction thật |
| `npm run verify:tab-lock` | Kiểm chứng khóa tài khoản khi mở 2 tab |
| `npm run verify:failover` | Kiểm chứng timeout/circuit breaker/bulkhead |
| `npm run verify:crash` | Chạy 12 test runtime: process guard, error handler, deadline, probe |
| `npm run test:auth` | 8 test: timeout, breaker, bulkhead |
| `npm run test:evaluate` | 14 test: tiên quyết, batch, cache/invalidate, chấm điểm |
| `npm run test:reg` | 7 test: retry deadlock, khóa Redis |
| `npm run test:runtime` | 12 test: process guard, error handler, deadline, probe |
| `npm run test:sync` | 14 test: chuẩn hóa event + DLQ + pool config |
| `npm run test:scripts` | 6 test: drift + SQL backfill |
| `npm run docker:up` / `docker:down` | Bật/tắt stack chính |
| `npm run docker:logs` | Theo dõi log stack chính |
| `npm run tunnel` | Mở Cloudflare Quick Tunnel tới Gateway 3000 |
| `npm run tunnel:serveo` | Tunnel dự phòng qua Serveo khi Cloudflare bị 429 |
| `npm run demo:reset` | Hủy đăng ký demo trên lớp thật `TEST01_L01` qua API, trả lại 1 slot |
| `npm run demo:reset:synthetic` | Tạo/reset lớp synthetic `LHP_DEMO_01` (dự phòng) |
| `npm run loadtest:seed` | Seed tài khoản load test `lt0001..ltNNNN` + `loadtest/accounts.json` |
| `npm run loadtest:reset` | Hủy đăng ký load test, xóa cache/rate-limit, trả lớp race về 1 slot |
| `npm run loadtest:cleanup` | Reset + xóa toàn bộ tài khoản/sinh viên load test |
| `npm run loadtest:ui` | Mở Locust UI (mặc định browse) tại `http://localhost:8089` |
| `npm run loadtest:race` | Race headless 50 VU tranh `TEST01_L01` |
| `npm run test:docker:up` | Build + bật stack test tự chứa |
| `npm run test:docker:integration` | 13 test tích hợp trên stack test |
| `npm run test:docker:crash` | 18 test sập node trên stack test |
| `npm run test:docker:distributed` | 42 test chứng minh tính phân tán (phân mảnh, Kafka async, eventual consistency, fail-closed) |
| `npm run test:docker:down` | Tắt stack test + xóa volume |

---

## 9. API

Tất cả endpoint nghiệp vụ đi qua Gateway `http://localhost:3000` và yêu cầu
đăng nhập, trừ khi ghi chú khác. Client gửi token của tab qua header
`Authorization: Bearer <token>`; nếu không có header, Gateway fallback cookie
session để tương thích ngược.

### 9.1. Xác thực / tài khoản

| Method | Endpoint | Mô tả |
|---|---|---|
| `POST` | `/api/login` | `{ "username": "...", "password": "..." }`; trả `token` + `user` |
| `POST` | `/api/logout` | Đăng xuất tab hiện tại (client xóa token; không phá tab khác) |
| `GET` | `/api/me` | Tài khoản hiện tại |
| `GET` | `/api/accounts` | Danh sách tài khoản (ADMIN) |
| `GET` | `/api/khoa` | Danh sách khoa |

**Phiên theo tab:** mỗi tab lưu token riêng trong `sessionStorage` và gửi qua
header `Authorization`. Vì vậy có thể đăng nhập 2 sinh viên khác nhau ở 2 tab
mà không ghi đè nhau. Token ký HMAC-SHA256 bằng `SESSION_SECRET`, hết hạn sau
`AUTH_TOKEN_TTL_SEC` giây (mặc định 24 giờ).

### 9.2. Đăng ký học phần (Gateway)

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/api/registration/periods` | Đợt đăng ký từ Shared DB |
| `GET` | `/api/registration/courses` | Môn học; hỗ trợ `?ma_khoa=CNTT` |
| `GET` | `/api/registration/classes` | Lớp đang mở, gộp từ 3 Node; node lỗi → `X-Degraded-Nodes` |
| `GET` | `/api/registration/prerequisites` | Trạng thái đủ/thiếu tiên quyết của các môn đang mở |
| `GET` | `/api/registration/my-classes` | Lớp đang giữ chỗ còn hạn / đã xác nhận |
| `POST` | `/api/registration/register` | Giữ chỗ 5 phút; body `{ "ma_lop": "..." }` (chấp nhận cả `ma_lhp`) |
| `POST` | `/api/registration/confirm-all` | Xác nhận các lớp `PENDING` còn hạn; hold quá hạn bị hủy, không hồi sinh |
| `POST` | `/api/registration/cancel` | Hủy lớp; body `{ "ma_lop": "..." }` |
| `GET` | `/api/health` | Readiness: DB, 3 Node, Evaluate, Redis, breaker |
| `GET` | `/api/health/live` | Liveness Gateway, không phụ thuộc dependency |

### 9.3. Chấm điểm (Gateway → Evaluate)

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/api/grades` | Danh sách sinh viên đã xác nhận (GIANG_VIEN) |
| `GET` | `/api/grades/:ma_sv/prerequisite-courses` | Các lớp môn tiên quyết của sinh viên (GIANG_VIEN) |
| `POST` | `/api/grades` | Lưu/sửa điểm; `{ "ma_sv", "ma_lop", "diem_so" }` (GIANG_VIEN) |

### 9.4. API nội bộ của Node (3001–3003)

Node **không có** `/periods` và `/courses`; hai endpoint đó do Gateway query
Shared DB. Node dùng header `x-user-ma-sv` do Gateway truyền vào và không tự
xác thực người dùng.

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/health` | DB, Kafka, Redis, `outboxPending` |
| `GET` | `/health/live` | Liveness của process Node |
| `GET` | `/api/registration/classes` | Lớp đang mở của Node |
| `GET` | `/api/registration/classes/:ma_lop` | Đúng một lớp (định tuyến nhanh) |
| `GET` | `/api/registration/my-classes` | Lớp `PENDING` còn hạn + `CONFIRMED` của sinh viên |
| `POST` | `/api/registration/register` | Giữ chỗ có hạn; body `{ "ma_lop": "..." }` |
| `POST` | `/api/registration/confirm-batch` | Xác nhận hold còn hạn; body `{ "ma_lop": ["..."] }` |
| `POST` | `/api/registration/cancel` | Hủy; body `{ "ma_lop": "..." }` |

### 9.5. Evaluate Service (3004)

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/health` | Shared DB + 3 Node DB, dò song song |
| `GET` | `/health/live` | Liveness |
| `GET` | `/api/evaluate/students` | Sinh viên đã xác nhận + số môn có thể chấm |
| `GET` | `/api/evaluate/students/:ma_sv/prerequisite-courses` | Lớp môn tiên quyết của sinh viên |
| `GET` | `/api/evaluate/grades` | Danh sách lớp đã xác nhận + điểm hiện có |
| `POST` | `/api/evaluate/grades` | Lưu/sửa điểm |
| `POST` | `/api/evaluate/prerequisites/check` | Kiểm tra **một** môn |
| `POST` | `/api/evaluate/prerequisites/check-batch` | Kiểm tra **nhiều** môn trong một lần (cache-backed) |

### 9.6. Sync Service (3005)

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/health` | Shared DB, Kafka enabled, trạng thái consumer |
| `GET` | `/dlq/stats` | Tổng event DLQ + thống kê theo topic/lý do |
| `GET` | `/health/live` | Liveness |

---

## 10. Luồng đăng ký và tính đúng đắn

1. Người dùng bấm đăng ký → Gateway kiểm tra rate limit, admission, khóa
   `lock:gateway:student:{maSv}` và hạn chót request.
2. Gateway chặn sớm nếu Redis báo lớp đã hết chỗ (`409 CLASS_FULL`).
3. Gateway đọc `my-classes` từ **cả 3 Node** để kiểm tra trùng lịch. Một node
   không phản hồi → `503 NODE_UNAVAILABLE`, **không ghi gì** (fail-closed).
4. Gateway lấy đúng lớp đích (`GET /classes/:ma_lop`) và gọi Evaluate kiểm tra
   tiên quyết. Evaluate đọc catalog + điểm SV từ cache (L1 RAM + L2 Redis),
   Shared DB chỉ bị gọi khi cache miss/hết hạn. Thiếu điều kiện →
   `400 PREREQUISITE_NOT_MET`. Evaluate lỗi/timeout → không ghi.
5. Gateway gọi Node sở hữu lớp. Node giữ slot bằng Lua Redis (nếu có), rồi mở
   transaction PostgreSQL:
   - `pg_advisory_xact_lock` theo mã SV;
   - dọn các hold `PENDING` đã quá hạn của chính SV (hoàn slot + outbox
     `COURSE_CANCELLED`) trước khi kiểm tra trùng;
   - `UPDATE lop_hoc_phan ... WHERE si_so_con_lai > 0 AND si_so_da_dang_ky < si_so_toi_da`;
   - `INSERT dang_ky_hoc_phan` trạng thái `PENDING` với
     `han_giu_cho = CURRENT_TIMESTAMP + HOLD_TTL_MINUTES`;
   - `INSERT outbox_event` `COURSE_HELD`;
   - `COMMIT`.
6. Outbox Publisher đẩy event lên Kafka; Sync Service ghi read-model Shared DB.
7. Job `holdExpiry` của mỗi Node quét định kỳ (mặc định 15 giây). Hold `PENDING`
   quá `han_giu_cho` bị compare-and-set sang `CANCELLED`, hoàn slot DB + Redis,
   xóa cache và phát `COURSE_CANCELLED`. `my-classes` cũng lọc bỏ hold quá hạn
   nên UI không hiển thị hold đã chết.
8. `confirm-all` kiểm tra lại tiên quyết cho toàn bộ lớp `PENDING` bằng một
   lần `check-batch`, rồi gọi `confirm-batch` trên từng Node. Node chỉ chuyển
   `PENDING → CONFIRMED` khi
   `han_giu_cho` vẫn còn hiệu lực; hold quá hạn bị hủy và trả
   `409 HOLD_EXPIRED` (hoặc xác nhận một phần kèm `ma_lop_het_han`).
9. `cancel` dùng compare-and-set trạng thái, hoàn slot đúng một lần và phát
   `COURSE_CANCELLED`.

**Không có giới hạn tổng tín chỉ (ví dụ 18 tín chỉ) trong code hiện tại.**
`so_tin_chi` chỉ được dùng để hiển thị ở frontend.

---

## 11. Kiểm chứng nhanh

```powershell
npm run test:runtime      # 12/12
npm run test:auth         # 13/13
npm run test:evaluate     # 14/14
npm run test:reg          # 7/7
npm run test:sync         # 14/14
npm run test:scripts      # 6/6

npm run verify:failover   # timeout, breaker, bulkhead
npm run verify:crash      # 12 test runtime (gồm process guard)
npm run verify:slot       # bộ đếm slot Redis
npm run verify:locks      # Lost Update thật trên DB
npm run verify:tab-lock   # khóa 2 tab

npm run audit:slots
npm run audit:concurrency
npm run audit:prereq
```

Kiểm tra sức khỏe:

```powershell
curl http://localhost:3000/api/health/live
curl http://localhost:3000/api/health
curl http://localhost:3001/health
curl http://localhost:3004/health
curl http://localhost:3005/health
```

Kiểm chứng bằng Docker (không cần cloud):

```powershell
npm run test:docker:up
npm run test:docker:integration   # 13/13
npm run test:docker:crash         # 18/18
npm run test:docker:distributed   # 42/42 - chứng minh tính phân tán
npm run test:docker:down
```

---

## 12. Lỗi thường gặp và mã lỗi

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| `401` khi gọi API | Chưa đăng nhập / token hết hạn hoặc không hợp lệ | Đăng nhập lại; tab tự xóa token và về trang đăng nhập |
| `403` khi đăng ký | Tài khoản không phải sinh viên | Dùng tài khoản `SINH_VIEN` |
| `409 CLASS_FULL` | Lớp hết chỗ (Redis hoặc DB) | Chọn lớp khác |
| `409 ALREADY_HELD` | Đã giữ chỗ lớp này | Xác nhận hoặc hủy lớp cũ |
| `409 HOLD_EXPIRED` | Hold quá 5 phút chưa xác nhận nên đã bị hủy | Đăng ký lại lớp nếu còn chỗ |
| `400 PREREQUISITE_NOT_MET` | Chưa đạt điều kiện tiên quyết | Học/đạt môn tiên quyết hoặc đăng ký song hành đúng kỳ |
| `429 RATE_LIMITED` | Thao tác quá nhanh | Chờ vài giây |
| `429 ACCOUNT_BUSY` | Tab/trình duyệt khác đang ghi cùng tài khoản | Chờ hoặc đóng tab kia |
| `503 NODE_UNAVAILABLE` | Một Node không phản hồi khi cần kiểm tra lịch | Kiểm tra Node, thử lại |
| `503 CLASS_LOOKUP_INCOMPLETE` | Không xác định được lớp vì Node sập | Kiểm tra Node chứa lớp |
| `503 ALL_NODES_UNAVAILABLE` | Cả 3 Node đều lỗi | Kiểm tra cụm Node |
| `503 PREREQUISITE_LOOKUP_INCOMPLETE` | Thiếu dữ liệu Node khi kiểm tra tiên quyết | Kiểm tra Node |
| `503 SERVICE_BUSY` / `OVERLOADED` | Quá tải/bulkhead/admission | Thử lại sau; kiểm tra service đích |
| `504 GATEWAY_TIMEOUT` / `UPSTREAM_TIMEOUT` | Service không phản hồi trong hạn | Kiểm tra service và timeout |
| `/api/health` có `degraded: true` | Node/DB/Evaluate/Redis lỗi | Xem mục tương ứng trong response |
| Không đồng bộ Shared DB | Kafka/Sync Service lỗi | Xem `GET :3005/health`, outbox `PENDING` |
| Event hỏng chặn partition | DLQ | `GET :3005/dlq/stats`, bảng `dead_letter_event`, topic `<topic>.dlq` |
| Shared DB lệch Node DB | Drift tích lũy | `npm run audit:drift` rồi `npm run backfill:shared` |

Chi tiết nguyên nhân và cách xử lý từng nhóm sự cố nằm trong các tài liệu
`CHONG_*.md` và `KAFKA_SYNC.md`.

---

## 13. CI/CD & Triển khai lên VM (DevOps)

Dự án đã tích hợp pipeline CI/CD đầy đủ bằng **GitHub Actions**, đẩy Docker image lên
**GitHub Container Registry (`ghcr.io`)** và triển khai lên **Azure VM (Ubuntu + Docker Compose)**:

- **CI + Continuous Deployment (Staging):** mỗi khi push lên `main`, [`.github/workflows/ci-cd.yml`](./.github/workflows/ci-cd.yml) chạy 5 stage:
  1. `1. Build` — `npm ci`, kiểm tra cú pháp `node --check`, build Docker image (`docker/Dockerfile`).
  2. `2. Test` — chạy 66 unit test (`node --test`) + container smoke test (chạy song song với Scan).
  3. `3. Security Scan` — `npm audit` + Trivy quét CVE trong image và secret trong mã nguồn.
  4. `4. Push image` — đẩy lên `ghcr.io/phamkimtung/lucky-wizard` với tag bất biến `sha-<commit>` và `latest` (bỏ qua trên Pull Request).
  5. `5. Deploy staging` — SSH vào Azure VM, chạy `deploy/deploy.sh` lên cổng `8080`, kiểm tra healthcheck 6 container (tự động rollback nếu lỗi) và chạy `deploy/smoke-test.sh`.
- **Continuous Delivery (Production):** [`.github/workflows/deploy-production.yml`](./.github/workflows/deploy-production.yml) chỉ chạy khi bấm **Run workflow**, nhập tag `sha-xxxxxxx` đã qua staging và gõ `DEPLOY`, deploy đúng image đó lên cổng `80` (*build once, deploy many*).
- **So sánh 3 công cụ CI/CD:** repo có kèm [`.gitlab-ci.yml`](./.gitlab-ci.yml) và [`Jenkinsfile`](./Jenkinsfile) tương đương.

Xem chi tiết trong bộ tài liệu [`docs/devops/`](./docs/devops/00-TONG-KET-DEVOPS.md):
- [`00-TONG-KET-DEVOPS.md`](./docs/devops/00-TONG-KET-DEVOPS.md) — tổng kết các hạng mục DevOps đã hoàn thành.
- [`01-LY-THUYET-CICD.md`](./docs/devops/01-LY-THUYET-CICD.md) — lý thuyết CI/CD, 5 stage và bảng so sánh 3 công cụ.
- [`02-HUONG-DAN-TRIEN-KHAI.md`](./docs/devops/02-HUONG-DAN-TRIEN-KHAI.md) — hướng dẫn dựng Azure VM và cấu hình GitHub Secrets/Variables.
- [`03-KICH-BAN-DEMO.md`](./docs/devops/03-KICH-BAN-DEMO.md) — kịch bản demo và câu hỏi vấn đáp.
