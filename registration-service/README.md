# Registration Service — Node khoa (CNTT / KT / CK)

Mỗi tiến trình `registration-service` đại diện **đúng một khoa** và làm việc với
**một Node DB riêng**. Cùng một mã nguồn được chạy 3 lần với `NODE_NAME` và
`PORT` khác nhau:

| Tiến trình | `NODE_NAME` | Port | Node DB |
|---|---|---:|---|
| Node CNTT | `CNTT` | 3001 | `NODE_CNTT_URL` |
| Node KT | `KT` | 3002 | `NODE_KT_URL` |
| Node CK | `CK` | 3003 | `NODE_CK_URL` |

Các script npm ở thư mục gốc đã gán sẵn biến môi trường:

```powershell
npm run start:cntt
npm run start:kt
npm run start:ck
npm run start:reg      # cả 3 node
```

## 1. Vai trò

- Đọc danh sách lớp đang mở, lịch học, giảng viên của khoa.
- Giữ chỗ một lớp (`PENDING`), xác nhận hàng loạt (`CONFIRMED`) và hủy.
- Bảo vệ sĩ số bằng Redis + PostgreSQL.
- Ghi `outbox_event` trong cùng transaction nghiệp vụ để đồng bộ Shared DB.
- Cung cấp health/readiness cho Gateway và supervisor.

Node **không** xác thực người dùng. Gateway đã xác thực session và truyền mã
sinh viên qua header `x-user-ma-sv`. Vì vậy **không mở trực tiếp Node ra
Internet**.

Node **không có** `/periods` và `/courses`; đây là endpoint Gateway query trực
tiếp Shared DB, không đi qua Node.

## 2. API

Router được mount tại `/api/registration`.

| Method | Endpoint | Header/Body | Mô tả |
|---|---|---|---|
| `GET` | `/health` | — | DB pools, Kafka, Redis, `outboxPending` |
| `GET` | `/health/live` | — | Liveness process |
| `GET` | `/api/registration/classes` | — | Lớp `trang_thai = 'MO'` + lịch học |
| `GET` | `/api/registration/classes/:ma_lop` | — | Đúng một lớp (định tuyến nhanh) |
| `GET` | `/api/registration/my-classes` | `x-user-ma-sv` hoặc `?ma_sv=` | Lớp `PENDING/CONFIRMED` của SV |
| `POST` | `/api/registration/register` | `x-user-ma-sv`, `{ "ma_lop": "..." }` | Giữ chỗ |
| `POST` | `/api/registration/confirm-batch` | `x-user-ma-sv`, `{ "ma_lop": ["..."] }` | Xác nhận nhiều lớp |
| `POST` | `/api/registration/cancel` | `x-user-ma-sv`, `{ "ma_lop": "..." }` | Hủy lớp |

Response danh sách có dạng `{ node: "CNTT", data: [...] }`; Gateway chuẩn hóa cả
`[...]` và `{ data: [...] }`.

### Mã lỗi thường gặp

| HTTP | `code` | Khi nào |
|---:|---|---|
| `400` | — | Thiếu `ma_sv`/`ma_lop`, lớp đã đóng, body sai |
| `404` | — | Lớp không tồn tại, hoặc không có đăng ký còn hiệu lực để hủy |
| `409` | `CLASS_FULL` | Redis hoặc DB báo hết slot |
| `409` | `ALREADY_HELD` | Sinh viên đã giữ chỗ lớp này |
| `409` | — | Đã đăng ký lớp/môn này rồi |
| `429` | `BUSY` | Request trước của cùng SV đang xử lý (khóa Node) |
| `500` | — | Lỗi transaction/DB không phân loại được |
| `503` | `OVERLOADED` | `lock_timeout`/`statement_timeout`/deadlock kéo dài |
| `503` | `SERVICE_BUSY` | Lỗi ngoài transaction, không xử lý được |

## 3. Luồng ghi và tính đúng đắn

### 3.1. Giữ chỗ — `POST /register`

1. Thử giữ "vé" Redis bằng Lua `tryReserve`:
   - `slot:avail:{ma_lop}` — số slot còn lại;
   - `slot:holders:{ma_lop}` — tập sinh viên đang giữ.
2. Nếu Redis chưa có bộ đếm, script trả `unknown`; transaction DB sẽ khởi tạo bộ
   đếm từ `si_so_con_lai`.
3. Lấy khóa Redis theo SV (`lock:student:{maSv}`) để chặn double-submit.
4. Mở transaction PostgreSQL:
   - `pg_advisory_xact_lock` theo SV (nếu `DB_ADVISORY_LOCK != false`);
   - đọc thông tin lớp, kiểm tra `trang_thai = 'MO'`;
   - chặn đăng ký trùng lớp và trùng môn;
   - `UPDATE lop_hoc_phan` tăng sĩ số bằng phép ghi tương đối, có điều kiện biên;
   - `INSERT dang_ky_hoc_phan` trạng thái `PENDING`;
   - `INSERT outbox_event` `COURSE_HELD`;
   - `COMMIT`.
5. Nếu transaction lỗi: hoàn vé Redis (chỉ khi đã giữ) và trả lỗi phù hợp.
   Nếu gặp deadlock/serialization/lock timeout, giữ vé và retry toàn transaction.

### 3.2. Xác nhận — `POST /confirm-batch`

- Khóa các dòng `dang_ky_hoc_phan` theo `ORDER BY dk.ma_lop` để mọi transaction
  khóa nhiều dòng cùng thứ tự.
- Compare-and-set `PENDING → CONFIRMED`; nếu dòng đã bị đổi trạng thái thì bỏ qua.
- Mỗi lớp chuyển trạng thái thành công ghi một outbox `COURSE_REGISTERED`.
- Toàn bộ nằm trong một transaction; lỗi giữa chừng sẽ rollback.

### 3.3. Hủy — `POST /cancel`

- Khóa `lop_hoc_phan` trước, rồi cập nhật đăng ký (thứ tự cố định, tránh deadlock).
- Compare-and-set `PENDING|CONFIRMED → CANCELLED`.
- Hoàn slot bằng phép trừ tương đối, có điều kiện `si_so_da_dang_ky > 0`.
- Ghi outbox `COURSE_CANCELLED`.
- Gọi lặp lại không làm hoàn slot hai lần vì lần sau `rowCount = 0`.

## 4. Redis

| Key | Ý nghĩa |
|---|---|
| `slot:avail:{ma_lop}` | Số slot còn lại (Lua `RESERVE`/`RELEASE`) |
| `slot:holders:{ma_lop}` | Tập sinh viên đang giữ slot |
| `lock:student:{maSv}` | Khóa thao tác của một sinh viên tại Node |
| `cache:classes:{NODE}` | Cache danh sách lớp |
| `cache:class:{NODE}:{ma_lop}` | Cache một lớp |
| `cache:my:{NODE}:{maSv}` | Cache lớp của sinh viên |

Redis **fail-open**: nếu Redis lỗi, Node đi thẳng vào transaction DB. PostgreSQL
vẫn bảo đảm không oversell nhờ conditional UPDATE + unique index + trigger.

`slotReconciler` chạy lúc khởi động và mỗi `SLOT_RECONCILE_INTERVAL_MS`
(mặc định 60 giây), ghi lại `slot:avail` từ `si_so_con_lai` của các lớp đang mở.

## 5. Database và migration

Bảng chính trong Node DB:

- `lop_hoc_phan` — lớp, sĩ số, `version`, `updated_at`.
- `dang_ky_hoc_phan` — đăng ký `PENDING/CONFIRMED/CANCELLED`, `version`.
- `lich_hoc`, `mon_hoc`, `giang_vien`.
- `outbox_event` — event chờ publish.

Migration:

| File | Nội dung |
|---|---|
| `migrations/002_concurrency_safety.sql` | Unique index `uq_dang_ky_active_sv_lop`, trigger `trg_lop_slot_bounds` |
| `migrations/003_lost_update_deadlock.sql` | Cột `version`/`updated_at`, trigger `trg_lop_row_version`, `trg_dk_row_version`, `trg_lop_a_derive_slots` |

Chạy cho cả 3 Node:

```powershell
npm run migrate:reg
```

`migrate.js` chạy lần lượt 002 rồi 003 trên Node được chọn bởi `NODE_NAME`.
Cả hai migration idempotent. Nếu có đăng ký trùng còn hiệu lực, migration dừng
và yêu cầu xử lý dữ liệu trước (`audit:slots` → `fix:slots` →
`fix:slots:apply`).

## 6. Health

```json
{
  "service": "Course Registration Microservice",
  "status": "UP",
  "port": 3001,
  "node": "CNTT",
  "databases": { "shared": "ok", "cntt": "ok", "kt": "ok", "ck": "ok" },
  "kafka": { "enabled": true, "topic": "node-cntt-events" },
  "redis": { "enabled": true, "ready": true },
  "outboxPending": 0
}
```

- `/health/live` chỉ kiểm tra process, không phụ thuộc DB/Redis/Kafka.
- `/health` dò DB song song với hạn cứng `HEALTH_PROBE_TIMEOUT_MS`; DB treo trả
  `timeout` thay vì treo endpoint.

## 7. Cấu hình

Các biến quan trọng (đọc từ `.env` ở thư mục gốc hoặc `.env` của service):

```env
NODE_NAME=CNTT
PORT=3001

NODE_CNTT_URL=postgresql://...
SHARED_DB_URL=postgresql://...

UPSTASH_REDIS_URL=rediss://...
SLOT_COUNTER_TTL_SEC=21600
SLOT_RECONCILE_INTERVAL_MS=60000
READ_CACHE_TTL_SEC=2

STUDENT_LOCK_TTL_MS=5000
STUDENT_LOCK_WAIT_MS=750
DB_LOCK_TIMEOUT_MS=3000
DB_STATEMENT_TIMEOUT_MS=8000
DEADLOCK_RETRY_MAX=3
DEADLOCK_RETRY_BASE_MS=20
DB_ADVISORY_LOCK=true

REQUEST_TIMEOUT_MS=20000
HEALTH_PROBE_TIMEOUT_MS=1500
SHUTDOWN_TIMEOUT_MS=10000

KAFKA_BOOTSTRAP_SERVERS=...
KAFKA_CA_CERT_PATH=./certs/ca.pem
OUTBOX_POLL_INTERVAL_MS=2000
OUTBOX_BATCH_SIZE=50
```

Lưu ý: `PORT` do npm script gán, không phải `NODE_CNTT_PORT`. Nếu chạy thủ công,
phải tự đặt `NODE_NAME` và `PORT`.

## 8. Kiểm thử

Từ thư mục gốc:

```powershell
npm run test:reg          # 7 test: retry deadlock + khóa Redis
npm run verify:locks      # Lost Update thật trên 3 Node DB
npm run verify:tab-lock   # khóa tài khoản khi mở 2 tab
npm run audit:concurrency # cấu trúc version/trigger/sĩ số
npm run audit:slots       # dữ liệu trùng/oversell/lệch sĩ số
```

`test:reg` không cần DB/Redis; các lệnh `verify:*` cần kết nối thật và sẽ tạo
dữ liệu tạm rồi dọn dẹp.

## 9. Ghi chú vận hành

- Node có thể chạy khi Redis lỗi; chỉ mất lớp tăng tốc/khóa mềm.
- Node có thể chạy khi Kafka lỗi; outbox giữ `PENDING` và publisher thử lại.
- Khi shutdown, Node ngừng nhận request, dừng slot reconciler, dừng outbox
  publisher, đóng Kafka/Redis và thoát an toàn.
- Nếu process chết vì lỗi không cứu được, supervisor (`concurrently`) sẽ khởi
  động lại sau ~1 giây.
