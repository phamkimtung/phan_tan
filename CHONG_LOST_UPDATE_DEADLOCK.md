# Chống Lost Update và Deadlock trong luồng đăng ký

Tài liệu này mô tả hai lỗi đồng thời còn lại sau khi đã chống oversell, và cách
xử lý **đúng như code hiện tại**:

- **Lost Update** — hai transaction cùng đọc một dòng rồi cùng ghi; transaction
  ghi sau đè mất kết quả của transaction trước.
- **Deadlock** — hai transaction giữ khóa của nhau theo chiều ngược nhau và chờ
  nhau vô hạn.

## 1. Lost Update

### 1.1. Nơi từng có nguy cơ

| Vị trí | Dạng đọc-rồi-ghi | Hậu quả nếu không chặn |
|---|---|---|
| `lop_hoc_phan.si_so_da_dang_ky`, `si_so_con_lai` | Đọc sĩ số → tính toán → ghi giá trị tuyệt đối | Hai người đăng ký nhưng sĩ số chỉ tăng 1 |
| `dang_ky_hoc_phan.trang_thai` | Xác nhận/hủy cùng một đăng ký | Hủy bị ghi đè thành xác nhận (hoặc ngược lại) |
| `dang_ky_hoc_phan` (Shared DB) | Gateway ghi trực tiếp hoặc Kafka consumer ghi projection | Event `PENDING` đến muộn đè mất `CONFIRMED` |
| Bất kỳ bảng nghiệp vụ nào | `SELECT` lấy dòng → sửa trong JS → `UPDATE` | Mất cập nhật của transaction khác |

### 1.2. Cách đã xử lý

**a) Phép ghi tương đối, không ghi giá trị tuyệt đối**

Giữ/hoàn slot dùng `col = col + 1` / `col = col - 1` ngay trong một câu `UPDATE`,
kèm điều kiện biên. Đăng ký:

```sql
UPDATE lop_hoc_phan
SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
    si_so_con_lai    = si_so_con_lai    - 1,
    version          = version + 1,
    updated_at       = CURRENT_TIMESTAMP
WHERE ma_lop = $1
  AND trang_thai = 'MO'
  AND si_so_con_lai > 0
  AND si_so_da_dang_ky < si_so_toi_da;
```

Hủy:

```sql
UPDATE lop_hoc_phan
SET si_so_da_dang_ky = si_so_da_dang_ky - 1,
    si_so_con_lai    = si_so_con_lai    + 1,
    version          = version + 1,
    updated_at       = CURRENT_TIMESTAMP
WHERE ma_lop = $1
  AND si_so_da_dang_ky > 0;
```

PostgreSQL khóa dòng khi `UPDATE`; transaction thứ hai chờ rồi **đọc lại giá trị
mới nhất** (READ COMMITTED), nên không thể ghi đè kết quả của transaction thứ
nhất.

**b) Cột `version` + trigger tự tăng (optimistic locking)**

Migration `003_lost_update_deadlock.sql` thêm `version BIGINT` và `updated_at`
cho cả `lop_hoc_phan` và `dang_ky_hoc_phan`, rồi tạo:

- `trg_lop_row_version` trên `lop_hoc_phan`;
- `trg_dk_row_version` trên `dang_ky_hoc_phan`;
- cả hai gọi function `bump_row_version()`.

`bump_row_version()` chỉ tự tăng khi ứng dụng **không** tự gán version mới:

```sql
IF NEW.version IS NOT DISTINCT FROM OLD.version THEN
    NEW.version := OLD.version + 1;
END IF;
NEW.updated_at := CURRENT_TIMESTAMP;
```

Nhờ vậy cả hai cách viết (tự tăng trong SQL hoặc để trigger lo) đều đúng và
không bao giờ tăng hai lần.

Ứng dụng có thể chống lost update kiểu compare-and-set:

```sql
UPDATE lop_hoc_phan
SET ...
WHERE ma_lop = $1 AND version = $2;   -- $2 là version đã đọc trước đó
```

Nếu `rowCount = 0`, dòng đã bị transaction khác sửa → đọc lại và quyết định lại,
không ghi đè mù quáng.

**c) Compare-and-set trên trạng thái đăng ký**

- Xác nhận (`internalConfirmBatch`):

  ```sql
  UPDATE dang_ky_hoc_phan
  SET trang_thai = 'CONFIRMED', han_giu_cho = NULL
  WHERE ma_gd = $1
    AND trang_thai = 'PENDING'
    AND COALESCE(
          han_giu_cho,
          thoi_gian_dang_ky + ($2::numeric * INTERVAL '1 minute')
        ) > CURRENT_TIMESTAMP
  RETURNING version;
  ```

- Hủy (`internalCancel`):

  ```sql
  UPDATE dang_ky_hoc_phan
  SET trang_thai = 'CANCELLED',
      thoi_gian_huy = CURRENT_TIMESTAMP,
      han_giu_cho = NULL
  WHERE ma_sv = $1 AND ma_lop = $2
    AND trang_thai IN ('PENDING','CONFIRMED')
  RETURNING ma_gd, ma_lop, hoc_ky, nam_hoc,
            thoi_gian_dang_ky, thoi_gian_huy, version;
  ```

Nếu transaction khác đã đổi trạng thái trước, `rowCount = 0` và thao tác hiện tại
**bỏ qua thay vì ghi đè**. Nhờ đó gọi hủy lặp lại cũng không hoàn slot hai lần,
và hold đã hết hạn không thể bị xác nhận thành `CONFIRMED`.

**c2) Compare-and-set cho hold quá hạn**

Job `services/holdExpiry.js` và nhánh dọn hold trong transaction đăng ký dùng
cùng điều kiện:

```sql
UPDATE dang_ky_hoc_phan
SET trang_thai = 'CANCELLED',
    thoi_gian_huy = CURRENT_TIMESTAMP,
    han_giu_cho = NULL
WHERE ma_gd = $1
  AND trang_thai = 'PENDING'
  AND COALESCE(
        han_giu_cho,
        thoi_gian_dang_ky + ($2::numeric * INTERVAL '1 minute')
      ) <= CURRENT_TIMESTAMP
RETURNING version;
```

Chỉ một transaction thắng; các transaction khác `rowCount = 0` nên không hoàn
slot hai lần. Redis/cache chỉ được hoàn **sau khi COMMIT**.

**d) Trigger suy ra sĩ số ngay tại DB**

Migration 003 tạo function `derive_lop_slot_counters()` và trigger
`trg_lop_a_derive_slots`:

```sql
NEW.si_so_con_lai := NEW.si_so_toi_da - NEW.si_so_da_dang_ky;
```

Tên trigger cố tình bắt đầu bằng `trg_lop_a_` để PostgreSQL chạy nó **trước**
`trg_lop_row_version` và `trg_lop_slot_bounds` (thứ tự alphabet: `a` < `r` < `s`).
Nhờ vậy bước kiểm tra biên luôn thấy giá trị sĩ số đã được suy ra.

Hệ quả: dù ứng dụng có ghi lên một `si_so_con_lai` đã cũ, DB vẫn tự tính lại. Cặp
cột sĩ số không thể lệch do Lost Update.

**e) Shared DB / Kafka projection**

- Sync Consumer dùng `processed_event` để dedupe và `last_event_id` để chống
  out-of-order: chỉ ghi khi event mới hơn bản ghi hiện có (hoặc bản ghi chưa có
  `last_event_id`).
- Gateway ở chế độ `sync`/`dual` dùng upsert có điều kiện:
  - không hạ cấp `CONFIRMED` → `PENDING`;
  - không "hồi sinh" `CANCELLED` → `CONFIRMED`;
  - vẫn cho phép `CANCELLED` → `PENDING` khi sinh viên đăng ký lại.

## 2. Deadlock

### 2.1. Nguyên nhân

Deadlock xảy ra khi hai transaction giữ khóa theo chiều ngược nhau, ví dụ:

- T1 khóa lớp A → chờ đăng ký B;
- T2 khóa đăng ký B → chờ lớp A.

### 2.2. Cách đã xử lý

**a) Thứ tự khóa cố định**

Mọi luồng ghi tuân theo cùng một thứ tự:

```text
1. pg_advisory_xact_lock theo mã sinh viên
2. Dòng lop_hoc_phan
3. Dòng dang_ky_hoc_phan
4. INSERT outbox_event
```

- `internalRegister`: khóa advisory theo SV, rồi `UPDATE lop_hoc_phan` (khóa lớp)
  trước khi `INSERT dang_ky_hoc_phan`.
- `internalCancel`: khóa advisory theo SV, rồi `SELECT ... FROM lop_hoc_phan
  WHERE ma_lop = $1 FOR UPDATE` **trước**, sau đó mới cập nhật đăng ký.
- `internalConfirmBatch`: khóa advisory theo SV, rồi
  `SELECT ... ORDER BY dk.ma_lop FOR UPDATE OF dk`, nên mọi transaction khóa
  nhiều dòng theo cùng một thứ tự.

**b) Retry tự động khi deadlock**

`withTransactionRetry()` trong `registration-service/lib/concurrency.js`:

- Nhận diện **`40P01`** (deadlock), **`40001`** (serialization failure),
  **`55P03`** (lock timeout ngắn).
- Chạy lại **toàn bộ transaction** với connection mới.
- Backoff: `DEADLOCK_RETRY_BASE_MS × 2^(attempt-1)` + jitter ngẫu nhiên.
- Mặc định `DEADLOCK_RETRY_MAX=3` lần.
- **Không** retry `57014` (statement timeout) hay lỗi nghiệp vụ.
- Khi retry, vé Redis của request đăng ký **được giữ nguyên**; chỉ hoàn vé nếu
  thất bại hẳn.

**c) Transaction ngắn, có timeout**

`beginTransaction()` chạy:

```sql
BEGIN;
SET LOCAL lock_timeout = '3000ms';
SET LOCAL statement_timeout = '8000ms';
```

Hai biến `DB_LOCK_TIMEOUT_MS` và `DB_STATEMENT_TIMEOUT_MS` chỉ áp dụng cho
transaction hiện tại, không ảnh hưởng connection khác. Pool nhỏ (mặc định 10
kết nối/pool) để không dồn hàng đợi quá dài trên Neon.

**d) Lỗi nghẽn được phân loại rõ**

`isOverloadError()` coi `55P03`, `57014`, `40001`, `40P01` là quá tải và trả:
`503 OVERLOADED` (trong transaction) hoặc `503 SERVICE_BUSY` (ngoài transaction),
kèm `Retry-After` khi phù hợp — thay vì treo hoặc trả 500 mơ hồ.

## 3. Tệp thay đổi

| Tệp | Vai trò |
|---|---|
| `registration-service/migrations/002_concurrency_safety.sql` | Unique index `uq_dang_ky_active_sv_lop`, `chk_no_oversell`, trigger `trg_lop_slot_bounds` |
| `registration-service/migrations/003_lost_update_deadlock.sql` | `version`/`updated_at`, `trg_lop_row_version`, `trg_dk_row_version`, `trg_lop_a_derive_slots` |
| `registration-service/migrations/004_hold_expiry.sql` | Backfill `han_giu_cho`, trigger `trg_dk_set_hold_expiry`, index hold quá hạn |
| `registration-service/migrate.js` | Chạy lần lượt migration 002, 003 và 004 cho từng Node |
| `registration-service/lib/concurrency.js` | `withTransactionRetry`, `isRetryableConflict`, `beginTransaction`, `lockStudentTx` |
| `registration-service/lib/holdPolicy.js` | Dọn hold quá hạn trong transaction, CAS trạng thái |
| `registration-service/services/holdExpiry.js` | Job nền tự hủy hold PENDING quá hạn |
| `registration-service/controllers/registrationController.js` | Ghi tương đối, compare-and-set, thứ tự khóa, retry deadlock |
| `auth-service/server.js` | Upsert Shared DB có điều kiện, chống ghi đè trạng thái |
| `shared/lock.js` | Khóa phân tán `SET NX PX`, chờ ngắn, mở khóa bằng Lua |
| `scripts/audit-concurrency-safety.js` | Kiểm tra migration/trigger/sĩ số (chỉ đọc) |
| `scripts/verify-lock-safety.js` | Kiểm chứng Lost Update bằng transaction đồng thời thật |
| `scripts/verify-tab-lock.js` | Kiểm chứng khóa theo tài khoản khi mở 2 tab |
| `registration-service/tests/concurrency.test.js` | Unit test retry deadlock (offline) |
| `frontend/js/tabSync.js` | Đồng bộ dữ liệu và khóa thao tác giữa các tab |
| `frontend/js/dashboard.js` | Báo tab khác làm mới, chặn 2 tab thao tác cùng lúc |

## 4. Cách bật và kiểm chứng

```powershell
# 1. Áp dụng migration (idempotent) cho cả 3 Node
npm run migrate:reg

# 2. Kiểm tra cấu trúc DB đã đủ cột/trigger
npm run audit:concurrency
# kỳ vọng: tất cả OK, "Lớp lệch cặp cột sĩ số: 0"

# 3. Kiểm chứng Lost Update bằng giao dịch đồng thời thật
#    (tự tạo lớp tạm, chạy transaction song song, rồi xóa)
npm run verify:locks
# kỳ vọng mỗi node:
#   1) Hai transaction tăng sĩ số: 1/2 thắng
#   2) Hai transaction dùng cùng version cũ: 1/2 thắng
#   3) Ghi con_lai=999 (sai): DB tự sửa lại đúng

# 4. Unit test retry deadlock (không cần DB)
npm run test:reg
```

Sau khi chạy migration hoặc đổi code, **khởi động lại các service**:

```powershell
npm start
```

## 5. Tinh chỉnh

| Biến | Ý nghĩa | Mặc định |
|---|---|---|
| `DEADLOCK_RETRY_MAX` | Số lần thử lại transaction | 3 |
| `DEADLOCK_RETRY_BASE_MS` | Backoff cơ sở | 20 ms |
| `DB_LOCK_TIMEOUT_MS` | Chờ khóa tối đa trong transaction | 3000 ms |
| `DB_STATEMENT_TIMEOUT_MS` | Chạy câu lệnh tối đa trong transaction | 8000 ms |
| `DB_ADVISORY_LOCK` | Khóa transaction theo mã SV | `true` |

## 6. Lưu ý

- `si_so_con_lai` là **cột suy ra** bởi `trg_lop_a_derive_slots`. Không coi giá
  trị ứng dụng gửi lên là nguồn sự thật cho cột này.
- Retry chỉ an toàn khi transaction chưa commit. Nếu connection đứt ngay sau
  `COMMIT`, request có thể trả lỗi dù dữ liệu đã ghi; unique index và kiểm tra
  trùng lớp bảo đảm lần thử lại không tạo bản ghi thứ hai.
- Deadlock vẫn có thể xảy ra ở tầng PostgreSQL (ví dụ một câu lệnh tự khóa nhiều
  bảng). Khi đó retry + timeout là lưới an toàn, còn thứ tự khóa cố định là biện
  pháp chính.
- `57014` (statement timeout) **không** được retry vì transaction có thể đã chạy
  quá lâu; trả `503 OVERLOADED` để người dùng thử lại.

## 7. Một tài khoản đăng nhập 2 tab

### 7.1. Vấn đề

Hai tab của cùng trình duyệt dùng chung cookie session, nhưng mỗi tab giữ một
bản dữ liệu riêng. Nếu cả hai tab cùng thao tác:

- Tab B vẫn hiển thị sĩ số/trạng thái cũ sau khi tab A đăng ký.
- Hai tab có thể đăng ký **hai lớp khác node** cùng lúc. Khóa theo từng Node
  không loại trừ được nhau vì mỗi Node là một DB riêng, nên cả hai đều thấy
  "không trùng lịch" và cùng ghi → tạo trùng lịch.
- Người dùng nhận lỗi khó hiểu (`BUSY`, `ALREADY_HELD`) hoặc thao tác bị treo.

### 7.2. Cách xử lý

**a) Khóa theo tài khoản ở Gateway (quan trọng nhất)**

Middleware `studentWriteLock` trong `auth-service/server.js` giữ khóa
`lock:gateway:student:{maSv}` cho toàn bộ chuỗi **đọc my-classes → kiểm tra →
ghi ở Node → đồng bộ Shared DB** của các endpoint ghi:

- `POST /api/registration/register`
- `POST /api/registration/confirm-all`
- `POST /api/registration/cancel`

Thông số: `GATEWAY_LOCK_TTL_MS=30000`, `GATEWAY_LOCK_WAIT_MS=3000`. Khóa được
nhả khi response `finish` hoặc `close`. Hết thời gian chờ mới trả
`429 ACCOUNT_BUSY` + `Retry-After: 1`.

Khóa này khác khóa ở Node (`lock:student:{maSv}`), nên không tự chặn lẫn nhau.
Tab thứ hai sẽ **chờ tối đa 3 giây** rồi mới chạy, nhờ đó nó đọc được dữ liệu
tab thứ nhất vừa ghi và phát hiện trùng lịch/môn.

**b) Chờ ngắn thay vì báo lỗi ngay**

`shared/lock.js` hỗ trợ `waitMs`: thay vì `SET NX` thất bại là trả lỗi, request
thử lại mỗi `LOCK_RETRY_MS` (mặc định 40 ms) trong giới hạn cho phép. Nhờ vậy
hai tab bấm gần nhau vẫn được tuần tự hóa thay vì một tab bị từ chối.

Nếu Redis không sẵn sàng, `acquireLock` trả handle `degraded` (fail-open) để
không chặn đăng ký; khi đó DB vẫn là chốt chặn cuối.

**c) Đồng bộ giao diện giữa các tab**

`frontend/js/tabSync.js` dùng `BroadcastChannel` (fallback `localStorage`):

- Tab vừa đăng ký/hủy/xác nhận phát sự kiện `registration-changed`.
- Tab còn lại hiện thông báo "Dữ liệu vừa được cập nhật từ tab khác..." và tự
  gọi lại `loadRegistrationData()`.
- Mỗi tab có `tabId` riêng trong `sessionStorage`.
- `acquireActionLock` dùng `localStorage` để ngăn hai tab cùng gửi request tại
  một thời điểm; đây chỉ là lớp hỗ trợ UX.
- Khi quay lại tab (`visibilitychange`/`focus`), dữ liệu được làm mới (giới hạn
  2 giây/lần).
- Tab khác đăng xuất → phát `session-ended` → các tab còn lại chuyển về
  `/login.html`.

**d) Xử lý session hết hạn**

Mọi thao tác ghi kiểm tra HTTP `401`: nếu session đã bị hủy (ví dụ tab khác
đăng xuất), trình duyệt chuyển về `/login.html` thay vì chỉ hiện "Lỗi kết nối".

### 7.3. Kiểm chứng

```powershell
npm run verify:tab-lock
# kỳ vọng:
# 1) Tab 2 lấy khóa khi tab 1 đang giữ: bị chặn (OK)
# 2) Tab 2 chờ rồi lấy được sau khi tab 1 nhả: OK
npm run test:reg
```

Kiểm thử thủ công:

1. Đăng nhập, mở tab A và tab B ở `/registration.html`.
2. Tab A đăng ký một lớp → tab B tự hiện thông báo và làm mới danh sách.
3. Bấm đăng ký ở cả hai tab gần như đồng thời → chỉ một thao tác chạy, tab kia
   chờ rồi xử lý tiếp; không tạo đăng ký trùng.

### 7.4. Tinh chỉnh

| Biến | Ý nghĩa | Mặc định |
|---|---|---|
| `GATEWAY_LOCK_TTL_MS` | TTL khóa tài khoản ở Gateway | 30000 ms |
| `GATEWAY_LOCK_WAIT_MS` | Chờ tối đa khi tab khác đang ghi | 3000 ms |
| `STUDENT_LOCK_TTL_MS` | TTL khóa ở tầng Node | 5000 ms |
| `STUDENT_LOCK_WAIT_MS` | Chờ khóa ở tầng Node | 750 ms |
| `LOCK_RETRY_MS` | Chu kỳ thử lại khóa | 40 ms |

### 7.5. Lưu ý

- `BroadcastChannel` chỉ hoạt động trong cùng trình duyệt. Hai trình duyệt khác
  nhau vẫn được bảo vệ bởi khóa Gateway; giao diện sẽ làm mới khi người dùng
  quay lại tab.
- Khóa Gateway fail-open khi Redis chết: dữ liệu vẫn đúng nhờ unique index +
  transaction DB, nhưng trường hợp 2 tab đăng ký 2 node cùng lúc có thể lọt qua
  kiểm tra trùng lịch (đánh đổi giống các lớp bảo vệ Redis khác).
