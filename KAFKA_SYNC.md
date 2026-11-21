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
│  - lỗi quá SYNC_MAX_RETRIES        │
│      └─> <topic>.dlq + dead_letter │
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

### 4.6. Message hỏng và DLQ

Mục tiêu: **một event hỏng không được chặn cả partition**. Sau khi đã thử
`SYNC_MAX_RETRIES` lần (hoặc gặp lỗi không thể retry), consumer chuyển event
sang Dead Letter Queue rồi commit offset để chạy tiếp.

| Tình huống | Xử lý |
|---|---|
| `message.value` rỗng | Commit offset, bỏ qua |
| JSON không parse được | Publish sang `<topic>.dlq` (`reason=INVALID_JSON`) rồi commit |
| Thiếu `ma_sv`/`ma_lop`, trạng thái sai | `INVALID_EVENT` → DLQ rồi commit |
| Lỗi DB tạm thời | Retry exponential backoff tối đa `SYNC_MAX_RETRIES` lần |
| Hết lượt retry | DLQ (`reason=MAX_RETRIES`) rồi commit |
| Không publish được DLQ | **Không commit**, ném lỗi để consumer restart và thử lại |

Quy trình publish DLQ:

1. Gửi message sang topic `<topic>.dlq` (cùng suffix cấu hình qua
   `KAFKA_DLQ_TOPIC_SUFFIX`, mặc định `.dlq`). Key vẫn là `ma_sv` nên giữ được
   thứ tự theo sinh viên.
2. Payload DLQ = payload gốc + object `_dlq` chứa `reason`, `error_message`,
   `attempts`, `source_topic`, `source_partition`, `source_offset`, `consumer`,
   `failed_at`. Với JSON hỏng, giữ nguyên chuỗi gốc ở `_dlq.raw_value`.
3. Ghi 1 dòng vào bảng `dead_letter_event` trên Shared DB để đếm/audit.
4. Chỉ sau khi publish DLQ thành công mới commit offset.

Vì bước publish DLQ là điều kiện tiên quyết của commit, event không bị mất:
hoặc được xử lý, hoặc nằm trong topic DLQ. Nếu bảng `dead_letter_event` lỗi,
consumer vẫn commit (event đã an toàn ở Kafka) và chỉ log cảnh báo.

Topic DLQ được tạo cùng topic nguồn bởi `npm run kafka:topics`:

```text
node-cntt-events.dlq
node-kt-events.dlq
node-ck-events.dlq
```

### 4.7. Đếm và audit DLQ

Bảng `dead_letter_event` (migration `002_dlq.sql`):

```sql
CREATE TABLE dead_letter_event (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_topic      VARCHAR(200) NOT NULL,
    source_partition  INT,
    source_offset     BIGINT,
    dlq_topic         VARCHAR(200) NOT NULL,
    consumer          VARCHAR(100) NOT NULL,
    event_id          BIGINT,
    source_node       VARCHAR(50),
    ma_sv             VARCHAR(20),
    ma_lhp            VARCHAR(30),
    event_type        VARCHAR(50),
    reason            VARCHAR(50) NOT NULL,   -- INVALID_JSON | INVALID_EVENT | NON_RETRYABLE | MAX_RETRIES
    error_message     TEXT,
    attempts          INT NOT NULL DEFAULT 0,
    payload           JSONB,
    failed_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    replayed_at       TIMESTAMP,
    UNIQUE (source_topic, source_partition, source_offset, consumer)
);
```

View `dlq_stats` tổng hợp nhanh:

```sql
SELECT * FROM dlq_stats ORDER BY so_event DESC;
```

Endpoint `GET http://localhost:3005/dlq/stats?limit=20` trả tổng số event, thống
kê theo topic/lý do và danh sách gần nhất. Health check cũng có `consumer.dlq`
(đếm trong phiên chạy hiện tại).

### 4.8. Dọn outbox đã publish

Outbox Publisher tự dọn event `SENT` cũ để bảng không phình mãi:

```sql
DELETE FROM outbox_event
WHERE id IN (
    SELECT id
    FROM outbox_event
    WHERE trang_thai = 'SENT'
      AND sent_at IS NOT NULL
      AND sent_at < CURRENT_TIMESTAMP - (7 * INTERVAL '1 day')
    ORDER BY id
    LIMIT 1000
);
```

- Chỉ xóa `trang_thai = 'SENT'` (đã publish). `PENDING`/`FAILED` **không** bị xóa.
- Chạy theo batch nhỏ (`OUTBOX_CLEANUP_BATCH_SIZE`), tối đa
  `OUTBOX_CLEANUP_MAX_BATCHES` batch mỗi vòng.
- Mặc định giữ `OUTBOX_RETENTION_DAYS=7` ngày, quét mỗi
  `OUTBOX_CLEANUP_INTERVAL_MS` (6 giờ) và chạy ngay 1 lần khi publisher khởi động.
- Tắt bằng `OUTBOX_CLEANUP_ENABLED=false`.
- Có thể chạy tay/cron: `npm run cleanup:outbox` (thêm `--dry-run` để chỉ đếm).

Schema dùng `trang_thai='SENT'` + `sent_at`; nếu DB cũ của bạn dùng
`PUBLISHED`/`published_at`, hãy đổi tên cột/giá trị trong
`registration-service/services/outboxCleanup.js` cho khớp.

## 5. Cài đặt

```powershell
# 1. Cài dependency cho service đồng bộ
npm install --prefix sync-service

# 2. Tạo bảng read-model + bảng dedupe trên Shared DB
npm run migrate:shared

# 3. Tạo topic (nếu cluster chưa tự tạo)
npm run kafka:topics
```

`npm run migrate:shared` chạy **toàn bộ** file trong `sync-service/migrations/`
theo thứ tự tên (idempotent):

- `001_shared_sync.sql`: bảng `dang_ky_hoc_phan` với PK `(ma_sv, ma_lhp)`;
  các cột `ma_khoa`, `hoc_ky`, `nam_hoc`, `thoi_gian_huy`, `source_node`,
  `last_event_id`, `synced_at` nếu bảng đã tồn tại từ trước; unique index
  `uq_shared_dang_ky_sv_lhp`; bảng `processed_event`.
- `002_dlq.sql`: bảng `dead_letter_event`, các index và view `dlq_stats`.

`npm run kafka:topics` tạo các topic từ `getAllSyncTopics()` (cả topic nguồn và
topic DLQ):

- `node-cntt-events`, `node-cntt-events.dlq`
- `node-kt-events`, `node-kt-events.dlq`
- `node-ck-events`, `node-ck-events.dlq`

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

# Cleanup outbox đã publish
OUTBOX_CLEANUP_ENABLED=true
OUTBOX_RETENTION_DAYS=7
OUTBOX_CLEANUP_INTERVAL_MS=21600000
OUTBOX_CLEANUP_BATCH_SIZE=1000
OUTBOX_CLEANUP_MAX_BATCHES=20

# DLQ
KAFKA_DLQ_TOPIC_SUFFIX=.dlq
SYNC_MAX_RETRIES=5
SYNC_RETRY_BASE_MS=500
SYNC_RESTART_DELAY_MS=5000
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
- `GET http://localhost:3005/dlq/stats` — tổng số event DLQ, thống kê theo
  topic/lý do và danh sách gần nhất (`?limit=20`).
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

-- Event hỏng đã vào DLQ (mới nhất)
SELECT id, source_topic, reason, event_id, ma_sv, ma_lhp,
       attempts, error_message, failed_at, replayed_at
FROM dead_letter_event
ORDER BY id DESC
LIMIT 20;

-- Đếm DLQ theo topic/lý do
SELECT * FROM dlq_stats ORDER BY so_event DESC;

-- Event SENT còn giữ lại (sẽ bị cleanup khi quá hạn)
SELECT COUNT(*) FROM outbox_event WHERE trang_thai = 'SENT';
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

## 9. Vận hành: đối soát, backfill, DLQ và cleanup

### 9.1. Đối soát drift Node DB ↔ Shared DB

```powershell
npm run audit:drift
npm run audit:drift -- --node=CNTT
npm run audit:drift -- --json
```

Script `scripts/audit-drift.js` chỉ đọc, so sánh bảng `dang_ky_hoc_phan` của
từng Node với Shared DB theo khóa nghiệp vụ **`ma_sv` + `ma_lop` +
`trang_thai`**:

- Node có thể có nhiều dòng lịch sử cho cùng `(ma_sv, ma_lop)` (hủy rồi đăng ký
  lại); script lấy dòng mới nhất (`id` lớn nhất) làm trạng thái hiện tại.
- In từng dòng lệch:
  - `[LỆCH TRẠNG THÁI] ma_sv=... | ma_lop=... | node=PENDING | shared=CONFIRMED`
  - `[THIẾU Ở SHARED] ...`
  - `[CHỈ CÓ Ở SHARED] ...`
- In tổng kết số khớp/lệch. Exit code `1` nếu có drift (dùng được trong CI/cron);
  thêm `--no-fail` để luôn exit `0`.
- `--json` xuất JSON để đưa vào dashboard/alert.

Drift là bình thường trong khoảng eventual-consistency (vài giây). Drift kéo dài
mới là sự cố: kiểm tra consumer lag, DLQ và outbox `PENDING`.

### 9.2. Backfill Shared DB

```powershell
npm run backfill:shared                    # ghi thật
npm run backfill:shared -- --dry-run       # chỉ đọc + rollback
npm run backfill:shared -- --node=CNTT,KT
npm run backfill:shared -- --batch=500
npm run backfill:shared -- --force         # Node DB thắng, bỏ qua guard
```

Script `scripts/backfill-shared.js`:

1. Đọc **toàn bộ** trạng thái hiện tại của `dang_ky_hoc_phan` trên từng Node
   (1 dòng mới nhất / `ma_sv` + `ma_lop`), kèm `ma_mon`, `ma_khoa` từ
   `lop_hoc_phan`.2. Upsert sang Shared DB theo `(ma_sv, ma_lhp)` bằng `ON CONFLICT ... DO UPDATE`.
   Chạy lại nhiều lần cho cùng kết quả (idempotent).
3. `last_event_id` của mỗi dòng lấy từ `MAX(outbox_event.id)` cùng `ma_gd`
   (index `idx_outbox_aggregate`). Nhờ vậy:
   - event cũ đến muộn không đè dữ liệu vừa backfill;
   - event mới hơn vẫn được consumer áp dụng;
   - không cần tắt consumer khi backfill.
   Mặc định `ON CONFLICT` chỉ UPDATE khi `last_event_id` của Node không cũ hơn
   bản ghi Shared, nên event vừa được consumer áp dụng trong lúc backfill đang
   chạy sẽ không bị ghi đè. Dùng `--force` nếu muốn Node DB thắng tuyệt đối.
4. `--dry-run` chạy đúng câu upsert trong transaction rồi `ROLLBACK`, nên kiểm
   tra được cả SQL lẫn số dòng mà không thay đổi dữ liệu.

Chạy `npm run migrate:reg` trước để có index `idx_outbox_aggregate` (migration
`005`) giúp bước lấy `MAX(outbox_event.id)` theo `ma_gd` nhanh hơn.

Nên chạy `audit:drift` trước và sau backfill. Backfill ghi đè Shared DB theo
trạng thái hiện tại của Node (Node DB là nguồn sự thật), vì vậy nếu một event
mới đang bay giữa lúc đọc Node và lúc ghi Shared, consumer vẫn áp dụng event đó
sau cùng nhờ `last_event_id`.

### 9.3. DLQ: kiểm tra và replay

```powershell
# Xem thống kê + 20 event gần nhất
Invoke-RestMethod http://localhost:3005/dlq/stats?limit=20

# Hoặc query trực tiếp
# SELECT * FROM dlq_stats ORDER BY so_event DESC;

# Phát lại event DLQ về topic nguồn
npm run replay:dlq -- --dry-run
npm run replay:dlq -- --limit=20
npm run replay:dlq -- --id=42
npm run replay:dlq -- --topic=node-cntt-events
```

`scripts/replay-dlq.js` publish lại payload gốc (bỏ object `_dlq`) về
`source_topic`, giữ key `ma_sv`, rồi đánh dấu `replayed_at`. Consumer dedupe bằng
`processed_event`, nên event đã xử lý sẽ bị bỏ qua; event chưa xử lý sẽ được áp
dụng bình thường.

Lưu ý khi vận hành:

- DLQ đầy thường do lỗi schema/payload hoặc Shared DB lỗi kéo dài. Nếu lỗi hạ
  tầng (DB sập), event sẽ vào DLQ sau `SYNC_MAX_RETRIES` lần; sửa nguyên nhân
  rồi replay.
- Nếu publish DLQ cũng lỗi (Kafka down), consumer **không commit**, dừng và tự
  khởi động lại sau `SYNC_RESTART_DELAY_MS`; event không bị mất.
- Có thể tăng `SYNC_MAX_RETRIES` nếu muốn chịu lỗi DB lâu hơn trước khi DLQ.

### 9.4. Cleanup outbox

Xem mục 4.8. Chạy tay:

```powershell
npm run cleanup:outbox -- --dry-run
npm run cleanup:outbox
npm run cleanup:outbox -- --node=CNTT --days=14
```

## 10. Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| Outbox luôn `PENDING` | Kafka credentials/CA, log `[Outbox]`, `GET /health` của node |
| Shared DB không cập nhật | Sync Service có chạy không, `GET :3005/health`, consumer group lag |
| Dữ liệu cũ hơn bị ghi đè | Kiểm tra `last_event_id`; consumer chỉ nhận event id lớn hơn |
| Event trùng sau restart | Bình thường (at-least-once); `processed_event` chặn ghi lặp |
| Consumer dừng sau lỗi DB | Xem log `[Sync]`, kiểm tra `SHARED_DB_URL`; consumer tự khởi động lại sau 5 giây |
| Muốn đồng bộ lại từ đầu | Đặt `KAFKA_FROM_BEGINNING=true` **và** xóa offset đã commit (hoặc dùng consumer group mới), rồi xóa `processed_event` của consumer tương ứng |
| Đổi tên consumer | `KAFKA_CONSUMER_NAME` là một phần khóa dedupe; đổi tên sẽ xử lý lại toàn bộ event |
| Partition bị kẹt vì 1 event hỏng | Kiểm tra `GET :3005/dlq/stats`; event phải nằm ở `<topic>.dlq` + `dead_letter_event`, không còn chặn offset |
| DLQ tăng liên tục | Xem `reason`/`error_message`; sửa payload/schema hoặc DB rồi `npm run replay:dlq` |
| Outbox phình to | `npm run cleanup:outbox -- --dry-run`; kiểm tra `OUTBOX_RETENTION_DAYS`, `OUTBOX_CLEANUP_ENABLED` |
| Shared DB lệch Node DB | `npm run audit:drift`, sau đó `npm run backfill:shared -- --dry-run` rồi chạy thật |

`KAFKA_FROM_BEGINNING=true` chỉ có tác dụng khi consumer **chưa có offset đã commit**;
nếu đã có offset, Kafka tiếp tục từ offset đó.

## 11. File liên quan

| File | Vai trò |
|---|---|
| `registration-service/controllers/registrationController.js` | Ghi nghiệp vụ + outbox trong cùng transaction |
| `registration-service/services/outboxPublisher.js` | Quét outbox, publish Kafka, đánh dấu `SENT`, chạy cleanup định kỳ |
| `registration-service/services/outboxCleanup.js` | Xóa event `SENT` quá `OUTBOX_RETENTION_DAYS` theo batch |
| `registration-service/migrations/005_outbox_cleanup_index.sql` | Index cho cleanup outbox + backfill theo `ma_gd` |
| `registration-service/config/kafka.js` | Producer, topic theo node, SSL/SASL |
| `sync-service/services/syncConsumer.js` | Consumer, retry, DLQ, commit offset, restart |
| `sync-service/services/dlq.js` | Publish `<topic>.dlq` + ghi `dead_letter_event` |
| `sync-service/services/registrationProjection.js` | Chuẩn hóa event, dedupe, upsert read-model |
| `sync-service/migrations/001_shared_sync.sql` | Bảng read-model + `processed_event` |
| `sync-service/migrations/002_dlq.sql` | Bảng `dead_letter_event` + view `dlq_stats` |
| `sync-service/config/kafka.js` | Consumer group, producer DLQ, danh sách topic |
| `sync-service/server.js` | Health check, `GET /dlq/stats`, khởi động consumer |
| `sync-service/create-topics.js` | Tạo topic nguồn + topic DLQ |
| `sync-service/tests/registrationProjection.test.js` | Unit test normalize/map event |
| `sync-service/tests/dlq.test.js` | Unit test payload/record DLQ |
| `scripts/audit-drift.js` | Đối soát Node DB ↔ Shared DB (chỉ đọc) |
| `scripts/backfill-shared.js` | Backfill idempotent Node DB → Shared DB |
| `scripts/cleanup-outbox.js` | Dọn outbox thủ công/qua cron |
| `scripts/replay-dlq.js` | Phát lại event DLQ về topic nguồn |
