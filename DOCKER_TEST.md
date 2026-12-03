# Docker Test Environment — Hướng dẫn

Bộ test Docker cho phép chạy **toàn bộ hệ thống microservice** trên máy local
**không cần** cloud services (Neon, Upstash, Aiven). Hỗ trợ test tích hợp và
test sập node (fault tolerance).

Kiểm chứng trên stack sạch (đã xóa volume):

- **13/13** test tích hợp PASS
- **18/18** test sập node PASS
- **42/42** test chứng minh tính phân tán PASS

---

## 1. Kiến trúc test

```
┌──────────────────────────────────────────────────────────────┐
│                    Docker Network: lw-test                    │
│                                                               │
│  ┌──────────┐  ┌────────┐  ┌────────┐  ┌─────────────┐       │
│  │PostgreSQL│  │ Redis  │  │ Kafka  │  │ kafka-init  │       │
│  │ 4 DBs    │  │        │  │ KRaft  │←─│ tạo topic   │       │
│  └────┬─────┘  └───┬────┘  └───┬────┘  └─────────────┘       │
│       │            │           │                              │
│  ┌────┴────────────┴───────────┴─────────────────────────┐    │
│  │                                                       │    │
│  │  ┌─────────┐      ┌────────────┐                      │    │
│  │  │  Auth   │─────▶│  Evaluate  │                      │    │
│  │  │ Gateway │      │  Service   │                      │    │
│  │  │ :3000   │      │   :3004    │                      │    │
│  │  └────┬────┘      └────────────┘                      │    │
│  │       │                                               │    │
│  │  ┌────┴─────┬──────────┬──────────┐                   │    │
│  │  ▼          ▼          ▼          ▼                   │    │
│  │ Node      Node       Node       Sync                  │    │
│  │ CNTT      KT         CK        Service                │    │
│  │ :3001     :3002      :3003      :3005                 │    │
│  └───────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

`kafka-init` là container one-shot: chờ Kafka healthy, tạo
`node-{cntt,kt,ck}-events` + `<topic>.dlq` (3 partition), rồi thoát. Các service
Node/Sync chỉ start sau khi nó hoàn tất (`service_completed_successfully`).

---

## 2. Yêu cầu

- **Docker Desktop** (hoặc Docker Engine + Compose v2)
- Khoảng **2 GB RAM** trống cho containers
- PowerShell 5.1+ (Windows) để chạy script test

Kiểm tra nhanh:

```powershell
docker version
docker compose version
```

Nếu Docker Desktop chưa chạy, mở nó trước và chờ engine sẵn sàng.

---

## 3. Lệnh nhanh

### 3.1. Khởi động stack test

```powershell
docker compose -f docker-compose.test.yml up --build -d
```

Lần đầu build image mất ~2-3 phút; các lần sau dùng cache. Sau khi `up` trả về,
chờ ~20-30 giây để tất cả healthy.

Kiểm tra:

```powershell
docker compose -f docker-compose.test.yml ps
```

Mong đợi **10 container** (9 container chạy + 1 job tạo topic đã xong):

| Container | Vai trò | Trạng thái |
|---|---|---|
| `lw-test-pg` | PostgreSQL 16 (shared + 3 node DB) | healthy |
| `lw-test-redis` | Redis 7 | healthy |
| `lw-test-kafka` | Kafka KRaft | healthy |
| `lw-test-kafka-init` | Tạo topic + DLQ (one-shot) | Exited (0) |
| `lw-test-auth` | Gateway + frontend | healthy |
| `lw-test-evaluate` | Chấm điểm / tiên quyết | healthy |
| `lw-test-node-cntt` | Node CNTT | healthy |
| `lw-test-node-kt` | Node KT | healthy |
| `lw-test-node-ck` | Node CK | healthy |
| `lw-test-sync` | Kafka → Shared DB | healthy |

> `lw-test-kafka-init` nằm ở trạng thái `Exited (0)` là **bình thường**, không
> phải lỗi. Đây là job tạo topic rồi kết thúc.

Mở giao diện: **<http://localhost:13000>**

### 3.2. Health check

```powershell
curl.exe -s http://localhost:13000/api/health/live
curl.exe -s http://localhost:13000/api/health
```

Kỳ vọng `/api/health/live` trả `ok`; `/api/health` có `degraded: false`,
`sharedDb: "ok"`, các node `ok`, `evaluateService: "ok"`, `redis.ready: true`.

### 3.3. Chạy test tích hợp

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-integration.ps1
```

Test bao gồm:

- Health check Gateway + Evaluate (Evaluate kiểm tra qua `docker exec` vì
  không publish cổng 3004)
- Đăng nhập `sv001 / 123456`
- Xem danh sách lớp (tất cả + lọc theo khoa)
- Đăng ký học phần
- Xem lớp đã đăng ký
- Tải frontend

Kết quả mong đợi: `KET QUA: 13/13 PASS, 0 FAIL`.

### 3.4. Chạy test sập node

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-node-crash.ps1
```

Script tự `docker stop/start/restart` các container `lw-test-node-*` và
`lw-test-evaluate`, sau đó kiểm tra phản ứng của Gateway.

| # | Kịch bản | Kỳ vọng |
|---|---|---|
| 1 | Kill node KT | Gateway sống, health degraded, breaker phát hiện |
| 2 | Xem lớp khi KT sập | 200 partial: còn CNTT + CK, lớp KT 503/rỗng |
| 3 | Đăng ký khi KT sập | 503 fail-closed (không đủ dữ liệu lịch) |
| 4 | Restart node KT | Tự phục hồi, breaker đóng, hết degraded |
| 5 | Kill Evaluate | Gateway + xem lớp vẫn hoạt động |
| 6 | Kill tất cả node | Liveness OK, request lớp trả `503 ALL_NODES_UNAVAILABLE` |
| 7 | Restart tất cả | Hồi phục hoàn toàn, danh sách lớp đầy đủ |
| 8 | Rapid restart CNTT | Partial trong lúc restart, hồi phục nhanh |

Kết quả mong đợi: `Tong so test: 18 — PASS: 18 — FAIL: 0`.

### 3.5. Chạy test chứng minh tính phân tán

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-distributed.ps1
# hoặc: npm run test:docker:distributed
```

Bộ test này dùng tài khoản `sv002` và lớp `LHP_KT_01`, tự dừng/bật
`lw-test-sync`, `lw-test-node-kt`, `lw-test-evaluate` để chứng minh 10 tính
chất phân tán:

| # | Nhóm kiểm chứng | Chứng minh điều gì |
|---|---|---|
| 1 | Phân mảnh dữ liệu | Mỗi Node có database riêng (`node_cntt`, `node_kt`, `node_ck`); mỗi DB chỉ chứa lớp của khoa mình, không lẫn khoa khác |
| 2 | Aggregator | Gateway gọi song song 3 Node và gộp kết quả; lọc `?ma_khoa=KT` chỉ trả lớp KT |
| 3 | Giao tiếp nội bộ | Auth gọi được `node-kt:3002` qua DNS Docker; Evaluate không publish cổng ra host |
| 4 | Ghi cục bộ + Outbox | Khi Sync tắt, Node vẫn ghi DB cục bộ + outbox và publish event `COURSE_HELD` lên Kafka (`SENT`) |
| 5 | Eventual consistency | Shared DB **chưa** đổi khi Sync tắt; bật Sync thì event được áp dụng, đo được độ trễ |
| 6 | Idempotency | `processed_event` chỉ có 1 bản ghi cho mỗi `(nguon_node, event_id)`; projection không bị nhân đôi |
| 7 | Partial availability | Dừng node KT: xem lớp vẫn 200, còn dữ liệu CNTT + CK, header `X-Degraded-Nodes: KT` |
| 8 | Fail-closed | Thiếu node KT hoặc Evaluate sập: thao tác ghi bị chặn 5xx, không ghi dữ liệu sai |
| 9 | Circuit breaker | Health chuyển `degraded` khi node sập và tự hết degraded sau khi node hồi phục |
| 10 | Kafka | Topic có 3 partition; consumer group `shared-db-registration-sync` đang hoạt động |

Kết quả mong đợi: `Tong so test: 42 — PASS: 42 — FAIL: 0`.

> Lưu ý: Evaluate sập có thể trả `503` (circuit mở) hoặc `504` (timeout). Test
> chỉ yêu cầu status `>= 500` vì điều cốt lõi là **không ghi DB**.

### 3.6. Test thủ công

```powershell
# Kill một node
docker stop lw-test-node-kt

# Xem trạng thái + dữ liệu partial
curl.exe -s http://localhost:13000/api/health
curl.exe -s http://localhost:13000/api/registration/classes

# Đăng ký lúc thiếu node -> 503
curl.exe -s -o NUL -w "%{http_code}" -X POST http://localhost:13000/api/registration/register `
  -H "Content-Type: application/json" -d '{"ma_lop":"LHP_CNTT_01"}'

# Restart
docker start lw-test-node-kt
docker restart lw-test-node-cntt   # kill + start nhanh
```

### 3.7. Xem log

```powershell
docker compose -f docker-compose.test.yml logs -f
docker logs -f lw-test-auth
docker logs -f lw-test-sync
docker logs lw-test-kafka-init
```

### 3.7. Dừng / dọn dẹp

```powershell
# Dừng, giữ data
docker compose -f docker-compose.test.yml down

# Dừng + xóa toàn bộ data test
docker compose -f docker-compose.test.yml down -v
```

---

## 4. Ports

| Service | Container | Host port |
|---|---|---|
| Auth Gateway + frontend | `lw-test-auth` | **13000** |
| PostgreSQL | `lw-test-pg` | 15432 |
| Redis | `lw-test-redis` | 16379 |
| Kafka (external listener) | `lw-test-kafka` | 9094 |

Các service nội bộ (`evaluate:3004`, `node-*:3001-3003`, `sync:3005`) chỉ truy
cập được từ trong Docker network, không expose ra host. Đây là lý do test
integration kiểm tra Evaluate bằng `docker exec lw-test-evaluate wget ...`.

Kết nối DB test từ máy host nếu cần:

```powershell
docker exec -it lw-test-pg psql -U testuser -d shared_db
docker exec -it lw-test-pg psql -U testuser -d node_cntt
```

Xem đăng ký đã đồng bộ:

```sql
SELECT ma_sv, ma_lhp, trang_thai, source_node
FROM dang_ky_hoc_phan
ORDER BY synced_at DESC;
```

> Shared DB dùng cột **`ma_lhp`**; DB node dùng **`ma_lop`**. Đây là điểm dễ
> nhầm khi query thủ công.

---

## 5. Tài khoản demo

| Username | Password | Vai trò |
|---|---|---|
| `admin` | `123456` | ADMIN |
| `sv001` | `123456` | SINH_VIEN (CNTT) |
| `sv002` | `123456` | SINH_VIEN (KT) |
| `sv003` | `123456` | SINH_VIEN (CK) |
| `gv001` | `123456` | GIANG_VIEN |

Chỉ dùng cho môi trường test. Không dùng mật khẩu này khi public Internet.

---

## 6. Khác biệt so với production

| | Stack chính (`docker-compose.yml`) | Stack test (`docker-compose.test.yml`) |
|---|---|---|
| PostgreSQL | Neon (cloud) | `lw-test-pg` local |
| Redis | Upstash (cloud, TLS) | `lw-test-redis` local, no TLS |
| Kafka | Aiven (SASL + SSL) | `lw-test-kafka` KRaft, plaintext |
| SSL | `PG_SSL` theo `.env` | `PG_SSL=false` |
| Gateway port | 3000 | 13000 |
| Data | Bền vững trên cloud | Xóa khi `down -v` |
| Restart policy | `unless-stopped` | `"no"` (test chủ động kill) |
| Timeout/breaker | Giá trị production | Rút ngắn để test nhanh |

Stack chính và stack test dùng **Kafka khác nhau**, nên chạy song song vẫn an
toàn. Tuy nhiên trên **cùng một cụm Kafka** chỉ chạy một `sync-service` cho mỗi
consumer group `shared-db-registration-sync`; scale nhiều replica sẽ chia
partition và gây xử lý trùng/lệch.

---

## 7. Troubleshooting

| Hiện tượng | Nguyên nhân / Cách xử lý |
|---|---|
| `failed to connect to the docker API` | Docker Desktop chưa chạy. Mở Docker Desktop, chờ engine sẵn sàng rồi chạy lại. |
| `port is already allocated` (13000/15432/16379/9094) | Một stack test cũ hoặc process khác đang giữ cổng. `docker compose -f docker-compose.test.yml down`, hoặc đổi port trong file compose. |
| `This server does not host this topic-partition` | Đã xử lý bằng `kafka-init`. Nếu vẫn thấy trong log cũ, đó là log trước khi topic được tạo; Sync có retry sau 5 giây. Kiểm tra `docker logs lw-test-kafka-init`. |
| `lw-test-kafka-init` exit khác 0 | Xem `docker logs lw-test-kafka-init`. Thường do Kafka chưa healthy; chạy `docker compose -f docker-compose.test.yml up -d kafka-init`. |
| Test báo `Unable to connect` tới 3004 | Đúng thiết kế: 3004 không publish. Dùng `docker exec` hoặc kiểm tra qua `/api/health` của Gateway. |
| Login/test lỗi sau khi đổi schema | Volume cũ còn dữ liệu. `down -v` rồi `up --build -d` để chạy lại init SQL sạch. |
| `sv001` báo đã đăng ký lớp | Dữ liệu test từ lần chạy trước. `down -v` để reset, hoặc dùng lớp/tài khoản khác. |
| Container healthy nhưng `up` in nhiều dòng wait | Bình thường: Compose chờ `depends_on` + healthcheck. Kiểm tra `ps`; nếu tất cả healthy là xong. |
| Script PowerShell bị chặn execution policy | Thêm `-ExecutionPolicy Bypass` như các lệnh ở trên. |

Xem log lỗi nhanh:

```powershell
docker compose -f docker-compose.test.yml logs --tail 100 | Select-String -Pattern "error|Error|ECONN|timeout|refused"
```

---

## 8. Chạy stack chính (cloud)

Nếu muốn test bản dùng `.env` thật (Neon/Upstash/Aiven):

```powershell
docker compose up -d --build
docker compose ps
docker compose logs -f auth
# mở http://localhost:3000
docker compose down
```

Khác với stack test:

- Không có container Postgres/Redis/Kafka; service kết nối cloud theo `.env`.
- Gateway publish cổng **3000**.
- `restart: unless-stopped` và healthcheck production.
- Không chạy đồng thời hai `sync-service` trỏ cùng một cụm Kafka cloud.
- Cần `certs/ca.pem` nếu `KAFKA_SSL=true`; file `.pem` bị gitignore nên phải
  đặt thủ công (hoặc dùng `KAFKA_CA_CERT`). Thư mục `certs/` có `.gitkeep` để
  build image trên clone mới không lỗi `COPY certs`.

Để public ra Internet, xem [DEPLOY_TEST.md](DEPLOY_TEST.md) (Cloudflare Quick
Tunnel).

---

## 9. Public stack test ra Internet (tùy chọn)

`npm run tunnel` trỏ vào stack chính (`localhost:3000`). Muốn public **stack
test** (cổng 13000):

```powershell
npx cloudflared tunnel --url http://localhost:13000 --no-autoupdate
```

Copy URL `https://<random>.trycloudflare.com` in ra để test từ xa. Quick Tunnel
chỉ phù hợp test ngắn hạn, URL đổi mỗi lần chạy. Đổi mật khẩu tài khoản demo
trước khi chia sẻ công khai.
