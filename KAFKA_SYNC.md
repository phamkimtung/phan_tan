# Đồng bộ bất đồng bộ Node Khoa → Kafka → Shared DB

Tài liệu này mô tả cơ chế **Eventual Consistency** cho dữ liệu đăng ký học phần:
Node Khoa ghi dữ liệu vào DB cục bộ và outbox trong **cùng một transaction**, sau đó
một publisher đẩy sự kiện lên Kafka. Sync Service tiêu thụ sự kiện và cập nhật
read-model trên Shared DB.

Gateway không còn phụ thuộc vào Shared DB để trả kết quả đăng ký, nên độ trễ và
độ sẵn sàng của Shared DB không chặn luồng nghiệp vụ chính.

## 1. Kiến trúc

```text
POST /register
      │
      ▼
┌──────────────────────────────┐
│ Node Khoa (CNTT/KT/CK)       │
│  BEGIN                       │
│   - giữ slot (FOR UPDATE)    │
│   - INSERT dang_ky_hoc_phan  │
│   - INSERT outbox_event      │
│  COMMIT                      │
└──────────────┬───────────────┘
               │ outbox_event (PENDING)
               ▼
┌──────────────────────────────┐
│ Outbox Publisher (mỗi node)  │
│  SELECT ... FOR UPDATE       │
│         SKIP LOCKED          │
│  publish Kafka               │
│  UPDATE outbox -> SENT       │
└──────────────┬───────────────┘
               │ node-cntt-events / node-kt-events / node-ck-events
               ▼
┌──────────────────────────────┐
│ Sync Service (consumer group)│
│  - dedupe processed_event    │
│  - upsert Shared DB          │
│  - commit offset sau commit  │
└──────────────┬───────────────┘
               ▼
        Shared DB: dang_ky_hoc_phan
```

## 2. Event schema

Publisher gửi JSON đã flatten:

```json
{
  "event_id": 42,
  "event_type": "COURSE_HELD",
  "aggregate_type": "DANG_KY",
  "aggregate_id": "7b1c...",
  "source_node": "CNTT",
  "occurred_at": "2026-11-08T09:00:00.000Z",
  "ma_gd": "7b1c...",
  "ma_sv": "sv001",
  "ma_lop": "CNTT01",
  "ma_mon": "INT101",
  "ma_khoa": "CNTT",
  "hoc_ky": "HK1",
  "nam_hoc": "2026-2027",
  "trang_thai": "PENDING",
  "thoi_gian_dang_ky": "2026-11-08T09:00:00.000Z",
  "thoi_gian_huy": null,
  "node": "CNTT"
}
```

Ánh xạ trạng thái:

| event_type | Shared DB `trang_thai` |
|---|---|
| `COURSE_HELD` / `REG_HELD` | `PENDING` |
| `COURSE_REGISTERED` / `REG_CONFIRMED` | `CONFIRMED` |
| `COURSE_CANCELLED` / `REG_CANCELLED` | `CANCELLED` |

## 3. Đảm bảo tính đúng đắn

- **At-least-once**: offset Kafka chỉ được commit sau khi transaction DB commit.
- **Idempotent**: bảng `processed_event` khóa theo `(nguon_node, event_id, consumer)`.
- **Chống out-of-order**: `dang_ky_hoc_phan.last_event_id` chỉ cho phép event mới hơn ghi đè. Bản ghi đã có event id sẽ không bị ghi đè bởi dữ liệu `null` (legacy/direct sync).
- **Không mất event**: outbox nằm cùng transaction nghiệp vụ; lỗi Kafka chỉ làm event ở lại `PENDING`.
- **Nhiều instance publisher**: `FOR UPDATE SKIP LOCKED` tránh 2 instance lấy cùng event.
- **Message hỏng**: Sync Service log rồi commit để không kẹt partition.

## 4. Cài đặt

```powershell
# 1. Cài dependency cho service đồng bộ
npm install --prefix sync-service

# 2. Tạo bảng read-model + bảng dedupe trên Shared DB
npm run migrate:shared

# 3. Tạo topic (nếu cluster chưa tự tạo)
npm run kafka:topics
```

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
```

`ca.pem` lấy từ Aiven Console. File `*.pem` đã nằm trong `.gitignore`, không commit.

## 5. Chạy hệ thống

```powershell
npm start            # Gateway + Evaluate + Sync Service + 3 Node
npm run start:sync   # chỉ chạy Sync Service
npm run test:sync    # unit test normalize event
```

Health check:

- `GET http://localhost:3005/health` — trạng thái consumer + Shared DB.
- `GET http://localhost:3001/health` — Node CNTT, gồm `kafka` và `outboxPending`.

## 6. Chế độ đồng bộ của Gateway

Biến `SHARED_SYNC_MODE`:

| Giá trị | Hành vi |
|---|---|
| `kafka` | Gateway không ghi Shared DB; Sync Service ghi từ event. Khuyến nghị. |
| `sync` | Gateway ghi trực tiếp như phiên bản cũ (không cần consumer). |
| `dual` | Ghi trực tiếp **và** vẫn phát event — dùng khi chuyển đổi/backfill. Sau khi bản ghi đã có `last_event_id`, event từ Kafka là nguồn cập nhật chính. |

Nếu chưa cấu hình Kafka, mặc định là `sync` để hệ thống vẫn hoạt động như cũ.

## 7. Kiểm tra dữ liệu đồng bộ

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

## 8. Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| Outbox luôn `PENDING` | Kafka credentials/CA, log `[Outbox]`, `GET /health` của node |
| Shared DB không cập nhật | Sync Service có chạy không, `GET :3005/health`, consumer group lag |
| Dữ liệu cũ hơn bị ghi đè | Kiểm tra `last_event_id`; consumer chỉ nhận event id lớn hơn |
| Event trùng sau restart | Bình thường (at-least-once); `processed_event` chặn ghi lặp |
| Muốn đồng bộ lại từ đầu | Đặt `KAFKA_FROM_BEGINNING=true`, hoặc xóa `processed_event` của consumer tương ứng rồi restart |
