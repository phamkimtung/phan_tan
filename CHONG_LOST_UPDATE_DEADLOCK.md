# Chống Lost Update và Deadlock trong luồng đăng ký

Tài liệu này mô tả hai lỗi đồng thời còn lại sau khi đã chống oversell/bán quá slot:

- **Lost Update** — hai transaction cùng đọc một dòng, rồi cùng ghi; transaction ghi sau
  đè mất kết quả của transaction trước.
- **Deadlock** — hai transaction giữ khóa của nhau theo chiều ngược nhau và chờ nhau vô hạn.

## 1. Lost Update

### 1.1. Nơi từng có nguy cơ

| Vị trí | Dạng đọc-rồi-ghi | Hậu quả nếu không chặn |
|---|---|---|
| `lop_hoc_phan.si_so_da_dang_ky`, `si_so_con_lai` | Đọc sĩ số → tính toán → ghi giá trị tuyệt đối | Hai người đăng ký nhưng sĩ số chỉ tăng 1 |
| `dang_ky_hoc_phan.trang_thai` | Xác nhận/hủy cùng một đăng ký | Hủy bị ghi đè thành xác nhận (hoặc ngược lại) |
| `dang_ky_hoc_phan` (Shared DB) | Gateway ghi trực tiếp hoặc Kafka consumer ghi projection | Event PENDING đến muộn đè mất CONFIRMED |
| Bất kỳ bảng nghiệp vụ nào | `SELECT` lấy dòng → sửa trong JS → `UPDATE` | Mất cập nhật của transaction khác |

### 1.2. Cách đã xử lý

**a) Phép ghi tương đối, không ghi giá trị tuyệt đối**

Giữ/hoàn slot dùng `col = col + 1` / `col = col - 1` ngay trong một câu `UPDATE`,
kèm điều kiện biên:

```sql
UPDATE lop_hoc_phan
SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
    si_so_con_lai    = si_so_con_lai    - 1
WHERE ma_lop = $1
  AND si_so_con_lai > 0
  AND si_so_da_dang_ky < si_so_toi_da;
```

PostgreSQL khóa dòng khi `UPDATE`; transaction thứ hai chờ rồi **đọc lại giá trị mới nhất**
(READ COMMITTED), nên không thể ghi đè kết quả của transaction thứ nhất.

**b) Cột `version` + trigger tự tăng (optimistic locking)**

Migration `003_lost_update_deadlock.sql` thêm `version BIGINT` và `updated_at` cho cả
`lop_hoc_phan` và `dang_ky_hoc_phan`. Trigger `bump_row_version()` tự tăng `version`
trên mọi `UPDATE` (không tăng hai lần nếu câu SQL đã tự tăng).

Ứng dụng có thể chống lost update kiểu compare-and-set:

```sql
UPDATE lop_hoc_phan
SET ...
WHERE ma_lop = $1 AND version = $2;   -- $2 là version đã đọc trước đó
```

Nếu `rowCount = 0`, dòng đã bị transaction khác sửa → đọc lại và quyết định lại,
không ghi đè mù quáng.

**c) Compare-and-set trên trạng thái đăng ký**

- Hủy: `UPDATE ... WHERE ma_sv = $1 AND ma_lop = $2 AND trang_thai IN ('PENDING','CONFIRMED')`
- Xác nhận: `UPDATE ... WHERE ma_gd = $1 AND trang_thai = 'PENDING'`

Nếu transaction khác đã đổi trạng thái trước, `rowCount = 0` và thao tác hiện tại
**bỏ qua thay vì ghi đè**.

**d) Trigger suy ra sĩ số ngay tại DB**

`trg_lop_a_derive_slots` luôn đặt:

```sql
NEW.si_so_con_lai := NEW.si_so_toi_da - NEW.si_so_da_dang_ky;
```

Nhờ vậy dù ứng dụng có ghi lên một giá trị `si_so_con_lai` đã cũ, DB vẫn tự tính lại.
Cặp cột sĩ số không thể lệch do lost update.

**e) Shared DB / Kafka projection**

- Sync Consumer đã có `last_event_id`: event cũ hơn không được ghi đè event mới hơn.
- Gateway (chế độ `sync`/`dual`) dùng upsert có điều kiện:
  - không hạ cấp `CONFIRMED` → `PENDING`;
  - không "hồi sinh" `CANCELLED` → `CONFIRMED`;
  - vẫn cho phép `CANCELLED` → `PENDING` khi sinh viên đăng ký lại.

## 2. Deadlock

### 2.1. Nguyên nhân

Deadlock xảy ra khi hai transaction giữ khóa theo chiều ngược nhau, ví dụ:

- T1 khóa lớp A → chờ đăng ký B
- T2 khóa đăng ký B → chờ lớp A

### 2.2. Cách đã xử lý

**a) Thứ tự khóa cố định**

Mọi luồng ghi tuân theo cùng một thứ tự:

```
1. pg_advisory_xact_lock theo mã sinh viên
2. Dòng lop_hoc_phan
3. Dòng dang_ky_hoc_phan
4. INSERT outbox_event
```

- `internalRegister`: khóa lớp (qua `UPDATE`) trước, rồi mới `INSERT` đăng ký.
- `internalCancel`: đã đổi từ "khóa đăng ký trước" sang **khóa lớp trước**
  (`SELECT ... FOR UPDATE` trên `lop_hoc_phan`), rồi mới cập nhật đăng ký.
- `internalConfirmBatch`: `SELECT ... FOR UPDATE` nhiều dòng có thêm `ORDER BY dk.ma_lop`,
  nên mọi transaction khóa nhiều dòng theo cùng một thứ tự.

**b) Retry tự động khi deadlock**

`withTransactionRetry()` trong `registration-service/lib/concurrency.js`:

- Nhận diện `40P01` (deadlock), `40001` (serialization failure), `55P03` (lock timeout ngắn).
- Chạy lại **toàn bộ transaction** với connection mới, backoff nhẹ + jitter
  (mặc định 3 lần, `DEADLOCK_RETRY_MAX`, `DEADLOCK_RETRY_BASE_MS`).
- Không retry `57014` (statement timeout) hay lỗi nghiệp vụ.
- Khi retry, vé Redis của request đăng ký **được giữ nguyên**, chỉ hoàn vé nếu thất bại hẳn.

**c) Transaction ngắn, có timeout**

- `lock_timeout` mặc định 3s, `statement_timeout` 8s cho từng transaction.
- Pool nhỏ (mặc định 10 kết nối/process) để không dồn hàng đợi quá dài trên Neon.

## 3. Tệp thay đổi

| Tệp | Vai trò |
|---|---|
| `registration-service/migrations/003_lost_update_deadlock.sql` | Cột `version`/`updated_at`, trigger tăng version, trigger suy ra sĩ số |
| `registration-service/migrate.js` | Chạy lần lượt migration 002 và 003 cho từng Node |
| `registration-service/lib/concurrency.js` | `withTransactionRetry`, `isRetryableConflict`, timeout |
| `registration-service/controllers/registrationController.js` | Ghi tương đối, compare-and-set, thứ tự khóa, retry deadlock |
| `auth-service/server.js` | Upsert Shared DB có điều kiện, chống ghi đè trạng thái |
| `scripts/audit-concurrency-safety.js` | Kiểm tra migration/trigger/sĩ số (chỉ đọc) |
| `scripts/verify-lock-safety.js` | Kiểm chứng thật lost update bằng transaction đồng thời |
| `registration-service/tests/concurrency.test.js` | Unit test retry deadlock (offline) |

## 4. Cách bật và kiểm chứng

```powershell
# 1. Áp dụng migration (idempotent) cho cả 3 Node
npm run migrate:reg

# 2. Kiểm tra cấu trúc DB đã đủ cột/trigger
npm run audit:concurrency
# kỳ vọng: tất cả OK, "Lớp lệch cặp cột sĩ số: 0"

# 3. Kiểm chứng lost update bằng giao dịch đồng thời thật
#    (tự tạo lớp tạm, chạy 2 transaction song song, rồi xoá)
npm run verify:locks
# kỳ vọng mỗi node:
#   1) Hai transaction tăng sĩ số: 1/2 thắng
#   2) Hai transaction dùng cùng version cũ: 1/2 thắng
#   3) Ghi con_lai=999 (sai): DB tự sửa lại đúng

# 4. Unit test retry deadlock (không cần DB)
npm run test:reg
```

Sau khi chạy, nhớ **khởi động lại các service** để nạp code mới:

```powershell
npm start
```

## 5. Tinh chỉnh

| Biến | Ý nghĩa | Gợi ý |
|---|---|---|
| `DEADLOCK_RETRY_MAX` | Số lần thử lại transaction | 3 (tăng nếu tranh chấp cao) |
| `DEADLOCK_RETRY_BASE_MS` | Backoff cơ sở | 20 ms |
| `DB_LOCK_TIMEOUT_MS` | Chờ khóa tối đa | 3000 ms |
| `DB_STATEMENT_TIMEOUT_MS` | Chạy câu lệnh tối đa | 8000 ms |
| `DB_ADVISORY_LOCK` | Khóa theo mã SV ở PostgreSQL | `true` |

## 6. Lưu ý

- Trigger `derive_lop_slot_counters` biến `si_so_con_lai` thành **cột suy ra**.
  Không nên coi giá trị gửi lên từ ứng dụng là nguồn sự thật cho cột này.
- Retry chỉ an toàn khi transaction chưa commit. Nếu connection đứt ngay sau `COMMIT`,
  request có thể trả lỗi dù dữ liệu đã ghi; unique index và kiểm tra trùng lớp
  đảm bảo lần thử lại không tạo bản ghi thứ hai.
- Deadlock vẫn có thể xảy ra ở tầng PostgreSQL (ví dụ khi một câu lệnh tự khóa nhiều
  bảng). Khi đó retry + timeout là lưới an toàn, còn thứ tự khóa cố định là biện pháp chính.
