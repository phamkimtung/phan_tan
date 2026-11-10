# Đồng bộ bất đồng bộ Node Khoa → Kafka → Shared DB

Tài liệu này mô tả cơ chế **Eventual Consistency** cho dữ liệu đăng ký học phần:
Node Khoa ghi dữ liệu vào DB cục bộ và outbox trong **cùng một transaction**, sau đó
một publisher đẩy sự kiện lên Kafka. Sync Service tiêu thụ sự kiện và cập nhật
read-model trên Shared DB.

Ở chế độ `kafka`, Gateway **không ghi trực tiếp** Shared DB, nên độ trễ và độ sẵn sàng
của Shared DB không chặn luồng nghiệp vụ chính.

## 1. Kiến trúc

```text
POST /api/registration/register
      │
      ▼
┌────────────────────────────────────┐
│ Node Khoa (CNTT/KT/CK)             │
│  BEGIN                             │
│   - UPDATE lop_hoc_phan có điều kiện│
│   - INSERT dang_ky_hoc_phan        │
│   - INSERT outbox_event (PENDING)  │
│  COMMIT                            │
└──────────────┬─────────────────────┘
               │ outbox_event (PENDING)
               ▼
┌────────────────────────────────────┐
│ Outbox Publisher (mỗi node)        │
│  SELECT ... FOR UPDATE SKIP LOCKED │
│  publish Kafka                     │
│  UPDATE outbox -> SENT             │
│  COMMIT                            │
└──────────────┬─────────────────────┘
               │ node-cntt-events / node-kt-events / node-ck-events
               ▼
┌────────────────────────────────────┐
│ Sync Service (consumer group)      │
│  - dedupe processed_event          │
│  - upsert Shared DB                │
│  - commit offset sau khi DB commit │
└──────────────┬─────────────────────┘
               ▼
        Shared DB: dang_ky_hoc_phan
```

## 2. Bảng outbox tại Node DB

Schema trong `db.txt`:

```sql
CREATE TABLE outbox_event (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    aggregate_type  VARCHAR(50) NOT NULL,
    aggregate_id    VARCHAR(50) NOT NULL,
    event_type      VARCHAR(50) NOT NULL,
    payload         JSONB NOT NULL,
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','SENT','FAILED')),
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         TIMESTAMP
);
CREATE INDEX idx_outbox_status_created ON outbox_event(trang_thai, created_at);
```

Code hiện tại dùng `PENDING` và `SENT`. Trạng thái `FAILED` có trong ràng buộc schema
nhưng publisher **không** đặt; lỗi Kafka được xử lý bằng rollback để event ở lại
`PENDING` và được thử lại.

Ba event type thật được ghi trong `registrationController.js`:

| Thời điểm | `event_type` | `trang_thai` trong payload |
|---|---|---|
| Giữ chỗ thành công | `COURSE_HELD` | `PENDING` |
| Xác nhận hàng loạt | `COURSE_REGISTERED` | `CONFIRMED` |
| Huỷ đăng ký **hoặc hold quá hạn** | `COURSE_CANCELLED` | `CANCELLED` |

## 3. Event schema

Publisher gửi JSON đã flatten: payload nghiệp vụ được trải phẳng, sau đó metadata
được ghi đè lên (metadata luôn thắng payload).

Ví dụ:

```json
{
  "event_id": 42,
  "event_type": "COURSE_HELD",
  "aggregate_type": "DANG_KY",
  "aggregate_id": "7b1c9f0e-....",
  "source_node": "CNTT",
  "occurred_at": "2026-11-10T09:00:00.000Z",
  "ma_gd": "7b1c9f0e-....",
  "ma_sv": "SV001",
  "ma_lop": "L-CNTT201-01",
  "ma_mon": "CNTT201",
  "ma_khoa": "CNTT",
  "hoc_ky": "HK1",
  "nam_hoc": "2026-2027",
  "trang_thai": "PENDING",
  "thoi_gian_dang_ky": "2026-11-10T09:00:00.000Z",
  "thoi_gian_huy": null,
  "han_giu_cho": "2026-11-10T09:05:00.000Z",
  "node": "CNTT"
}
```

`han_giu_cho` chỉ có ở event `COURSE_HELD` (hạn xác nhận). Event
`COURSE_CANCELLED` do job hủy hold quá hạn phát ra có cùng schema với hủy thủ
công; consumer chỉ cần `trang_thai = CANCELLED` và `thoi_gian_huy`.

| Trường | Nguồn |
|---|---|
| `event_id` | `outbox_event.id` (BIGINT identity của từng Node DB) |
| `event_type` | `outbox_event.event_type` |
| `aggregate_type` | `outbox_event.aggregate_type` (`DANG_KY`) |
| `aggregate_id` | `outbox_event.aggregate_id` (`ma_gd`) |
| `source_node` | `NODE_NAME` của process publisher |
| `occurred_at` | `outbox_event.created_at` dạng ISO |
| `ma_gd`, `ma_sv`, `ma_lop`, `ma_mon`, `ma_khoa`, `hoc_ky`, `nam_hoc`, `trang_thai`, `thoi_gian_dang_ky`, `thoi_gian_huy`, `han_giu_cho`, `node` | payload JSONB |

Kafka message dùng **key = `ma_sv`** (fallback `aggregate_id`), để mọi event của cùng
một sinh viên trên cùng topic đi vào cùng partition và giữ thứ tự.

Ánh xạ trạng thái ở consumer:

| `event_type` | Shared DB `trang_thai` |
|---|---|
| `COURSE_HELD` / `REG_HELD` | `PENDING` |
| `COURSE_REGISTERED` / `REG_CONFIRMED` | `CONFIRMED` |
| `COURSE_CANCELLED` / `REG_CANCELLED` | `CANCELLED` |

`REG_*` là tên cũ được giữ để tương thích; code phát hiện tại dùng `COURSE_*`.

## 4. Đảm bảo tính đúng đắn

### 4.1. Không mất event

- Outbox được ghi trong **cùng transaction** với nghiệp vụ. Nghiệp vụ rollback thì
  outbox cũng rollback; nghiệp vụ commit thì outbox chắc chắn có mặt.
- Publisher chỉ chạy khi Kafka được cấu hình. Nếu Kafka lỗi, transaction publisher
  rollback, event vẫn `PENDING`.
- Publisher luôn lên lịch lại trong `finally`, nên lỗi tạm thời không làm outbox
  "tắt im lặng".

### 4.2. At-least-once

- Publisher publish **từng message** rồi `UPDATE outbox_event SET trang_thai = 'SENT'`
  trong cùng transaction.
- Nếu một message publish thất bại, **toàn bộ batch** rollback → các event đã gửi
  trước đó trở lại `PENDING` và có thể được gửi lại.
- Consumer commit offset **sau** khi transaction DB commit. Nếu consumer chết trước
  khi commit offset, Kafka giao lại message.

Hệ quả: event có thể đến **hơn một lần**. Đây là lý do consumer phải idempotent.

### 4.3. Idempotent bằng `processed_event`

Bảng trên Shared DB:

```sql
CREATE TABLE processed_event (
    nguon_node    VARCHAR(50) NOT NULL,
    event_id      BIGINT NOT NULL,
    consumer      VARCHAR(50) NOT NULL,
    processed_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (nguon_node, event_id, consumer)
);
```

Consumer dùng:

```sql
INSERT INTO processed_event (nguon_node, event_id, consumer)
VALUES ($1, $2, $3)
ON CONFLICT DO NOTHING
RETURNING event_id;
```

`rowCount = 0` → event đã xử lý → commit transaction và bỏ qua. Việc claim event và
ghi projection nằm trong **cùng transaction**, nên không có trường hợp "đã đánh dấu
xử lý nhưng chưa ghi dữ liệu".

### 4.4. Chống out-of-order bằng `last_event_id`

`dang_ky_hoc_phan` trên Shared DB có `last_event_id BIGINT`. Upsert chỉ ghi khi:

```sql
WHERE dang_ky_hoc_phan.last_event_id IS NULL
   OR (EXCLUDED.last_event_id IS NOT NULL
       AND EXCLUDED.last_event_id > dang_ky_hoc_phan.last_event_id)
```

- Event cũ đến muộn **không** đè event mới.
- Bản ghi chưa có `last_event_id` (dữ liệu cũ/direct sync) có thể nhận event đầu tiên.
- Event không có `event_id` chỉ ghi được khi bản ghi hiện tại cũng chưa có
  `last_event_id`; publisher hiện tại luôn gắn `event_id`, nên trường hợp này chỉ
  dành cho dữ liệu legacy.

### 4.5. Nhiều publisher / nhiều consumer

- Publisher dùng `SELECT ... FOR UPDATE SKIP LOCKED`, nên hai instance không lấy
  cùng một event.
- Consumer dùng chung `KAFKA_CONSUMER_GROUP`; mỗi partition chỉ được một consumer
  trong group xử lý tại một thời điểm.
- `KAFKA_CONSUMER_NAME` là tên consumer dùng trong khóa dedupe `processed_event`;
  đổi tên này tương đương tạo một "consumer logic" mới và sẽ xử lý lại event.

### 4.6. Message hỏng

- JSON không hợp lệ → log, tăng `stats.invalid`, **commit offset** để không kẹt partition.
- Event thiếu `ma_sv`/`ma_lop` hoặc trạng thái không hợp lệ → lỗi `INVALID_EVENT`,
  cũng được commit.
- Lỗi DB tạm thời → retry tối đa `SYNC_MAX_RETRIES` lần với exponential backoff;
  hết lượt thì **không commit**, consumer dừng và được khởi động lại sau
  `SYNC_RESTART_DELAY_MS`.

## 5. Cài đặt

```powershell
# 1. Cài dependency cho service đồng bộ
npm install --prefix sync-service

# 2. Tạo bảng read-model + bảng dedupe trên Shared DB
npm run migrate:shared

# 3. Tạo topic (nếu cluster chưa tự tạo)
npm run kafka:topics
```

`npm run migrate:shared` chạy `sync-service/migrations/001_shared_sync.sql`
(idempotent). Script tạo:

- bảng `dang_ky_hoc_phan` với PK `(ma_sv, ma_lhp)`;
- các cột `ma_khoa`, `hoc_ky`, `nam_hoc`, `thoi_gian_huy`, `source_node`,
  `last_event_id`, `synced_at` nếu bảng đã tồn tại từ trước;
- unique index `uq_shared_dang_ky_sv_lhp`;
- bảng `processed_event`.

`npm run kafka:topics` tạo các topic từ `getSyncTopics()`:

- `node-cntt-events`
- `node-kt-events`
- `node-ck-events`

Mặc định 3 partition, replication factor 1; override bằng `KAFKA_TOPIC_PARTITIONS`
và `KAFKA_TOPIC_REPLICATION_FACTOR`. Có thể đổi tên từng topic bằng
`KAFKA_TOPIC_CNTT`, `KAFKA_TOPIC_KT`, `KAFKA_TOPIC_CK`, hoặc đổi danh sách consumer
bằng `KAFKA_SYNC_TOPICS`.

Cấu hình tối thiểu trong `.env` ở thư mục gốc:

```env
SHARED_DB_URL=postgresql://...
KAFKA_BOOTSTRAP_SERVERS=xxxx.aivencloud.com:14512
KAFKA_USER=avnadmin
KAFKA_PASSWORD=...
KAFKA_SASL_MECHANISM=scram-sha-256
KAFKA_SSL=true
KAFKA_CA_CERT_PATH=./certs/ca.pem
SHARED_SYNC_MODE=kafka

KAFKA_TOPIC_PREFIX=node
KAFKA_CONSUMER_GROUP=shared-db-registration-sync
KAFKA_CONSUMER_NAME=shared-db-sync
KAFKA_FROM_BEGINNING=true

OUTBOX_POLL_INTERVAL_MS=2000
OUTBOX_BATCH_SIZE=50
```

`ca.pem` lấy từ Aiven Console. File `*.pem` đã nằm trong `.gitignore`, không commit.

## 6. Chạy hệ thống

```powershell
npm start            # Gateway + Evaluate + Sync Service + 3 Node
npm run start:sync   # chỉ chạy Sync Service
npm run test:sync    # unit test normalize event
```

Health check:

- `GET http://localhost:3005/health/live` — process Sync Service còn sống.
- `GET http://localhost:3005/health` — trạng thái consumer + Shared DB.
  Trả `200` khi Shared DB `ok` và consumer đang chạy (hoặc Kafka chưa cấu hình);
  ngược lại `503` với `status: "DEGRADED"`.
- `GET http://localhost:3001/health` — Node CNTT, gồm `databases`, `kafka`,
  `redis`, `outboxPending`.
- `GET http://localhost:3001/health/live` — chỉ kiểm tra process Node.

## 7. Chế độ đồng bộ của Gateway

Biến `SHARED_SYNC_MODE` quyết định Gateway có ghi trực tiếp Shared DB hay không:

| Giá trị | Hành vi |
|---|---|
| `kafka` | Gateway **không** ghi Shared DB; Sync Service ghi từ event. Khuyến nghị khi đã có Kafka. |
| `sync` | Gateway ghi trực tiếp như phiên bản cũ (không cần consumer). |
| `dual` | Gateway ghi trực tiếp **và** vẫn phát event — dùng khi chuyển đổi/backfill. |

Nếu không đặt `SHARED_SYNC_MODE`:

- có `KAFKA_BOOTSTRAP_SERVERS` → mặc định `kafka`;
- không có Kafka → mặc định `sync`.

Lưu ý quan trọng:

- Trong code, `sync` và `dual` **đều bật ghi trực tiếp** (`DIRECT_SHARED_SYNC`);
  `dual` chỉ là tên gọi cho giai đoạn chuyển đổi.
- Node luôn ghi `outbox_event` và publisher chạy khi Kafka được cấu hình, **không phụ
  thuộc** `SHARED_SYNC_MODE`. Vì vậy ở chế độ `sync` có Kafka, event vẫn được phát;
  consumer vẫn ghi projection và upsert idempotent sẽ bỏ qua dữ liệu trùng.
- Nếu chưa cấu hình Kafka, publisher log cảnh báo và để event `PENDING`; không mất dữ liệu.

## 8. Kiểm tra dữ liệu đồng bộ

```sql
-- Event còn chờ gửi tại Node DB
SELECT trang_thai, COUNT(*) FROM outbox_event GROUP BY trang_thai;

-- Bản ghi Shared DB đã nhận event
SELECT ma_sv, ma_lhp, trang_thai, source_node, last_event_id, synced_at
FROM dang_ky_hoc_phan
ORDER BY synced_at DESC
LIMIT 20;

-- Event đã xử lý (dedupe)
SELECT * FROM processed_event ORDER BY processed_at DESC LIMIT 20;
```

Độ trễ đồng bộ mặc định khoảng `OUTBOX_POLL_INTERVAL_MS` (2 giây) cộng thời gian consumer.

Khi hold `PENDING` quá `HOLD_TTL_MINUTES`, job `holdExpiry` của Node ghi outbox
`COURSE_CANCELLED` trong cùng transaction hủy hold. Vì vậy Shared DB read-model
cũng chuyển sang `CANCELLED` (không còn `PENDING` treo) miễn là Kafka được cấu
hình và publisher/consumer hoạt động. Nếu Kafka chưa cấu hình, event nằm
`PENDING` trong outbox; dữ liệu Node DB vẫn là nguồn sự thật và không mất.

Kiểm tra nhanh bằng code:

```powershell
npm run test:sync
# 6/6 ĐẠT: map COURSE_*, payload lồng nhau, lỗi thiếu ma_sv/trạng thái sai
```

## 9. Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| Outbox luôn `PENDING` | Kafka credentials/CA, log `[Outbox]`, `GET /health` của node |
| Shared DB không cập nhật | Sync Service có chạy không, `GET :3005/health`, consumer group lag |
| Dữ liệu cũ hơn bị ghi đè | Kiểm tra `last_event_id`; consumer chỉ nhận event id lớn hơn |
| Event trùng sau restart | Bình thường (at-least-once); `processed_event` chặn ghi lặp |
| Consumer dừng sau lỗi DB | Xem log `[Sync]`, kiểm tra `SHARED_DB_URL`; consumer tự khởi động lại sau 5 giây |
| Muốn đồng bộ lại từ đầu | Đặt `KAFKA_FROM_BEGINNING=true` **và** xóa offset đã commit (hoặc dùng consumer group mới), rồi xóa `processed_event` của consumer tương ứng |
| Đổi tên consumer | `KAFKA_CONSUMER_NAME` là một phần khóa dedupe; đổi tên sẽ xử lý lại toàn bộ event |

`KAFKA_FROM_BEGINNING=true` chỉ có tác dụng khi consumer **chưa có offset đã commit**;
nếu đã có offset, Kafka tiếp tục từ offset đó.

## 10. File liên quan

| File | Vai trò |
|---|---|
| `registration-service/controllers/registrationController.js` | Ghi nghiệp vụ + outbox trong cùng transaction |
| `registration-service/services/outboxPublisher.js` | Quét outbox, publish Kafka, đánh dấu `SENT` |
| `registration-service/config/kafka.js` | Producer, topic theo node, SSL/SASL |
| `sync-service/services/syncConsumer.js` | Consumer, retry, commit offset, restart |
| `sync-service/services/registrationProjection.js` | Chuẩn hóa event, dedupe, upsert read-model |
| `sync-service/migrations/001_shared_sync.sql` | Bảng read-model + `processed_event` |
| `sync-service/config/kafka.js` | Consumer group, danh sách topic |
| `sync-service/server.js` | Health check + khởi động consumer |
| `sync-service/create-topics.js` | Tạo topic |
| `sync-service/tests/registrationProjection.test.js` | Unit test normalize/map event |
