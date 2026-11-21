# Chống bán quá slot (overselling) và nghẽn NeonDB khi traffic cao

Tài liệu này mô tả **hiện tượng, nguyên nhân và các lớp bảo vệ thật đang có trong
code** cho luồng giữ chỗ / xác nhận / hủy học phần. PostgreSQL là nguồn sự thật
cuối cùng; Redis chỉ là lớp giảm tải và cấp "vé vào cửa".

## 1. Hiện tượng

- Nhiều sinh viên cùng bấm đăng ký **slot cuối cùng** → có nguy cơ bán quá sĩ số.
- Vào giờ mở đăng ký, hàng nghìn request dồn vào NeonDB cùng lúc → truy vấn chậm,
  timeout, pool kết nối cạn, một số request treo.
- Một sinh viên bấm/gửi lại nhiều lần tạo hai đăng ký song song cho cùng lớp.

## 2. Nguyên nhân

1. **Kiểm tra rồi mới ghi (TOCTOU)**: đọc sĩ số, kiểm tra còn chỗ, sau đó mới ghi.
   Hai request đọc cùng lúc đều thấy "còn chỗ".
2. **Fan-out quá lớn mỗi lần đăng ký**: Gateway cũ tải **toàn bộ lớp của cả 3 node**
   rồi mới tìm 1 lớp. Mỗi request đăng ký sinh ra nhiều truy vấn danh sách nặng
   (`json_agg` lịch học) + gọi Evaluate + gọi node đích.
3. **Tranh chấp row lock**: hàng nghìn transaction cùng `UPDATE` một dòng
   `lop_hoc_phan`, tạo hàng đợi dài trên Neon.
4. **Connection storm**: mỗi process mở pool quá lớn, cộng thêm timeout mặc định
   rất dài.
5. **Double-submit**: kiểm tra trùng lớp/môn cũng là đọc-rồi-ghi, nên hai request
   đồng thời có thể cùng lọt qua.

## 3. Giải pháp nhiều lớp

### Lớp 1 — Redis: bộ đếm slot nguyên tử

Mỗi lớp có hai key:

| Key | Ý nghĩa |
|---|---|
| `slot:avail:{ma_lop}` | Số slot còn lại |
| `slot:holders:{ma_lop}` | Tập sinh viên đang giữ slot |

`registration-service/lib/slotCounter.js` dùng hai Lua script:

- **`RESERVE_LUA`**: thêm `maSv` vào `slot:holders`, kiểm tra `slot:avail` rồi
  `DECR` trong **một thao tác nguyên tử**. Kết quả:
  - `reserved` — đã giữ được 1 slot;
  - `already` — sinh viên đã giữ slot này, không trừ thêm;
  - `full` — bộ đếm bằng 0;
  - `unknown` — chưa có bộ đếm và không có giá trị khởi tạo, hoặc Redis lỗi.
- **`RELEASE_LUA`**: chỉ `INCR` khi `SREM` thực sự xóa được sinh viên khỏi
  `slot:holders`, nhờ vậy **hoàn slot đúng một lần**, gọi lặp không cộng đôi.

TTL mặc định của bộ đếm là `SLOT_COUNTER_TTL_SEC=21600` (6 giờ). Khi bộ đếm chưa
tồn tại, lần giữ đầu tiên sẽ khởi tạo từ `si_so_con_lai` đọc trong transaction DB.

### Lớp 2 — Node: giữ vé Redis + transaction có điều kiện

Luồng `POST /api/registration/register` tại node:

1. Thử `tryReserve(ma_lop, maSv, null)` **trước khi** mở transaction.
   - `full` → trả `409 CLASS_FULL`;
   - `already` → **không từ chối ngay**; có thể là vé cũ của hold đã hết hạn.
     Transaction bên dưới sẽ kiểm tra DB rồi quyết định;
   - Redis lỗi/`unknown` → đi tiếp, không chặn.
2. Lấy khóa Redis theo sinh viên `lock:student:{maSv}` (chờ tối đa
   `STUDENT_LOCK_WAIT_MS`, mặc định 750 ms).
3. Mở transaction, đặt `lock_timeout` + `statement_timeout`, khóa advisory theo
   `maSv`, **dọn hold PENDING quá hạn của SV** (hoàn slot + outbox
   `COURSE_CANCELLED`), rồi đọc thông tin lớp.
4. Nếu lúc đầu chưa giữ được vé, thử lại `tryReserve` với `si_so_con_lai` vừa đọc.
   Nếu Redis vẫn báo `already` nhưng DB không còn đăng ký hiệu lực, hoàn vé tàn
   dư rồi giữ lại một lần.
5. Kiểm tra trùng lớp, trùng môn; chạy `UPDATE` có điều kiện:

   ```sql
   UPDATE lop_hoc_phan
   SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
       si_so_con_lai    = si_so_con_lai    - 1,
       version          = version + 1,
       updated_at       = CURRENT_TIMESTAMP
   WHERE ma_lop = $1
     AND trang_thai = 'MO'
     AND si_so_con_lai > 0
     AND si_so_da_dang_ky < si_so_toi_da
   RETURNING ma_lop;
   ```

   `rowCount = 0` → `409 CLASS_FULL` (hoặc lớp đã đóng).
6. `INSERT dang_ky_hoc_phan` trạng thái `PENDING` với
   `han_giu_cho = CURRENT_TIMESTAMP + HOLD_TTL_MINUTES` + `INSERT outbox_event`
   `COURSE_HELD` trong **cùng transaction**, rồi `COMMIT`.
7. Transaction lỗi → hoàn vé Redis (nếu đã giữ) và trả lỗi phù hợp.
   Riêng deadlock/serialization/lock timeout: **giữ nguyên vé** và retry toàn bộ
   transaction (xem `CHONG_LOST_UPDATE_DEADLOCK.md`).

Khi hủy thành công, node gọi `slots.release(ma_lop, maSv)` sau khi transaction
`CANCELLED` đã commit.

**Hold quá hạn:** job `registration-service/services/holdExpiry.js` quét mỗi
`HOLD_EXPIRY_SWEEP_INTERVAL_MS` (mặc định 15 giây). Hold `PENDING` có
`han_giu_cho <= now` bị CAS sang `CANCELLED`, hoàn slot DB bằng phép trừ tương
đối, hoàn Redis sau commit và phát `COURSE_CANCELLED`. Nhờ vậy slot không bị
giữ vô hạn khi sinh viên bỏ ngang. `my-classes` cũng lọc hold quá hạn nên UI
không hiển thị hold đã chết.

### Lớp 3 — Gateway: chặn sớm, rate limit, admission, định tuyến nhẹ

`auth-service/server.js`:

- **Chặn sớm**: `isProbablyFull(maLop)` đọc `slot:avail:{ma_lop}` với timeout
  300 ms. Nếu `<= 0` → trả `409 CLASS_FULL` ngay, không gọi Evaluate/node.
- **Rate limit theo sinh viên** (`auth-service/lib/guards.js`, Redis `INCR` +
  `EXPIRE`):
  - đăng ký: `REGISTER_RATE_LIMIT=5` lần / `REGISTER_RATE_WINDOW_SEC=10` giây;
  - xác nhận/hủy: `WRITE_RATE_LIMIT=10` lần / 10 giây;
  - vượt → `429 RATE_LIMITED` + `Retry-After`.
- **Admission control**: tối đa `REGISTER_MAX_INFLIGHT=200` request ghi đang xử
  lý đồng thời trong process Gateway. Vượt → `503 OVERLOADED` + `Retry-After`.
- **Khóa theo tài khoản**: `studentWriteLock` giữ `lock:gateway:student:{maSv}`
  cho toàn bộ chuỗi đọc–kiểm tra–ghi (xem `CHONG_LOST_UPDATE_DEADLOCK.md`).
- **Định tuyến nhẹ**: `resolveTargetClass` chỉ gọi
  `GET /api/registration/classes/:ma_lop` trên các node và cache metadata ở
  `catalog:class:{maLop}` (`CLASS_META_TTL_SEC=30`). Không tải toàn bộ danh sách
  lớp để tìm một lớp.

### Lớp 4 — Cache đọc

`registration-service/lib/classCache.js`:

| Key | Nội dung |
|---|---|
| `cache:classes:{NODE}` | Danh sách lớp đang mở của node |
| `cache:class:{NODE}:{ma_lop}` | Một lớp |
| `cache:my:{NODE}:{maSv}` | Lớp `PENDING` còn hạn + `CONFIRMED` của sinh viên |

- TTL mặc định `READ_CACHE_TTL_SEC=2` giây để sĩ số hiển thị không quá cũ.
- Có **single-flight** trong từng process: cache miss đồng thời chỉ chạy **một**
  truy vấn DB, các request trùng key chờ chung kết quả.
- Sau mỗi thao tác ghi thành công, node xóa các key liên quan
  (`invalidateAfterWrite`).
- Redis lỗi → đọc thẳng DB.

### Lớp 5 — PostgreSQL là chốt chặn cuối

- **`UPDATE` có điều kiện** như trên: atomic, không thể vượt sĩ số kể cả khi bộ
  đếm Redis sai.
- **Unique index bộ phận** `uq_dang_ky_active_sv_lop` trên `(ma_sv, ma_lop)` với
  `WHERE trang_thai IN ('PENDING','CONFIRMED')` — chặn double-submit ở tầng DB.
- **Check constraint** `chk_no_oversell`:
  `si_so_da_dang_ky <= si_so_toi_da`.
- **Trigger `trg_lop_slot_bounds`** (migration 002) từ chối mọi `UPDATE` làm
  `si_so_da_dang_ky > si_so_toi_da`, hoặc sĩ số âm (`23514`).
- **Trigger `trg_lop_a_derive_slots`** (migration 003) luôn tính lại
  `si_so_con_lai = si_so_toi_da - si_so_da_dang_ky` trước khi kiểm tra biên.
- **Hạn giữ chỗ** `dang_ky_hoc_phan.han_giu_cho` (migration 004): PENDING quá hạn
  bị CAS sang `CANCELLED`; trigger `trg_dk_set_hold_expiry` tự gán hạn mặc định
  nếu một writer cũ insert PENDING thiếu `han_giu_cho`.
- **Timeout transaction**: `DB_LOCK_TIMEOUT_MS=3000`,
  `DB_STATEMENT_TIMEOUT_MS=8000`; pool có `connectionTimeoutMillis`,
  `statement_timeout`, `query_timeout` riêng.
- **Khóa advisory theo `maSv`**: `pg_advisory_xact_lock(hashtextextended($1, 0))`
  (bật/tắt bằng `DB_ADVISORY_LOCK`).

### Lớp 6 — Cấu hình pool

Mỗi process tạo pool riêng, mỗi pool có `max = PG_POOL_MAX` (mặc định 10).
Riêng Sync Service dùng `PG_POOL_MAX_SYNC` (mặc định 5) vì chỉ có 1 pool ghi
projection; nếu không đặt biến này thì Sync fallback về `PG_POOL_MAX`.
Số **Pool instance** trong repo:

| Process | Số pool | Ghi chú |
|---|---:|---|
| Gateway (`auth-service`) | 4 | Shared + CNTT + KT + CK |
| Evaluate (`evaluate-service`) | 4 | Shared + CNTT + KT + CK |
| Mỗi Node (`registration-service`) | 5 | 1 pool chính cho node hiện tại + 4 pool trong map `pools` tương thích |
| Sync (`sync-service`) | 1 | Shared DB |
| **Tổng** | **24** | 4 + 4 + 3 × 5 + 1 |

Trần lý thuyết = `23 × PG_POOL_MAX + PG_POOL_MAX_SYNC` = **235 kết nối** khi
`PG_POOL_MAX=10` và `PG_POOL_MAX_SYNC=5`.
Đây chỉ là **trần**, không phải số kết nối thường trực: pool mở kết nối lazily,
health probe chỉ dùng 1 kết nối mỗi pool, và admission control giới hạn số request
ghi đồng thời. Vì vậy **không dùng công thức "4 service × 10 = 40"**.

> Khi tinh chỉnh, hãy tính theo **số pool instance thực tế của từng process** và
> giới hạn kết nối của gói Neon, không chỉ theo số service.

## 4. Các tệp thay đổi

| Tệp | Vai trò |
|---|---|
| `shared/redis.js` | Client Redis dùng chung, timeout từng lệnh, fail-open |
| `registration-service/lib/slotCounter.js` | Lua giữ/hoàn slot nguyên tử |
| `registration-service/lib/concurrency.js` | Khóa theo SV, timeout transaction, retry deadlock |
| `registration-service/lib/classCache.js` | Cache đọc + single-flight |
| `registration-service/lib/holdPolicy.js` | Dọn hold quá hạn + hoàn slot trong transaction |
| `registration-service/services/holdExpiry.js` | Job tự hủy hold `PENDING` quá hạn |
| `registration-service/services/slotReconciler.js` | Đối soát `slot:avail` với `si_so_con_lai` |
| `registration-service/controllers/registrationController.js` | Luồng đăng ký/hủy/xác nhận |
| `registration-service/routes/registrationRoutes.js` | Thêm `GET /classes/:ma_lop`, bọc `asyncHandler` |
| `registration-service/migrations/002_concurrency_safety.sql` | Unique index, check constraint, trigger biên sĩ số |
| `registration-service/migrations/003_lost_update_deadlock.sql` | `version`, trigger suy ra sĩ số |
| `registration-service/migrate.js` | Chạy migration cho Node DB |
| `auth-service/lib/guards.js` | Rate limit + admission control |
| `auth-service/server.js` | Chặn sớm lớp đầy, định tuyến lớp nhanh, health Redis |
| `.env.example` | Biến Redis/timeout/pool |
| `scripts/verify-slot-lock.js` | Kiểm chứng bộ đếm slot bằng request đồng thời (chỉ Redis) |
| `scripts/audit-slots.js` | Audit dữ liệu đăng ký trên 3 Node DB (chỉ đọc) |
| `scripts/fix-slots.js` | Sửa dữ liệu trùng/lệch sĩ số (mặc định dry-run) |

## 5. Cách bật

1. Thêm vào `.env`:

   ```dotenv
   UPSTASH_REDIS_URL=rediss://default:...@....upstash.io:6379
   REDIS_ENABLED=true
   ```

2. Cài dependency (nếu chưa):

   ```powershell
   npm install
   npm install --prefix auth-service
   npm install --prefix registration-service
   ```

3. Áp dụng migration cho cả 3 Node DB:

   ```powershell
   npm run migrate:reg
   ```

   `migrate:reg` áp dụng 002, 003 và 004. Migration 004 backfill `han_giu_cho`
   cho các PENDING cũ và thêm trigger/index phục vụ job hủy hold quá hạn.

   Script sẽ dừng và liệt kê nếu phát hiện đăng ký trùng đang còn hiệu lực. Khi đó:

   ```powershell
   npm run audit:slots       # xem đăng ký trùng / oversell / lệch sĩ số
   npm run fix:slots         # chạy thử, không ghi
   npm run fix:slots:apply   # ghi thật: hủy bản trùng + tính lại sĩ số
   npm run migrate:reg       # chạy lại migration
   ```

4. Khởi động:

   ```powershell
   npm start
   ```

5. Kiểm tra:

   - `GET http://localhost:3001/health` → `redis.ready = true`.
   - `GET http://localhost:3000/api/health` → `redis.ready = true`, có
     `breakers` và `nodes`.

## 6. Kiểm chứng nhanh

```powershell
npm run verify:slot
```

Script chạy **50 request đồng thời** vào bộ đếm **3 slot** (chỉ Redis, không ghi
DB) và kiểm tra:

- đúng 3 người giữ được chỗ;
- 47 người nhận `full`;
- `slot:avail` còn 0;
- hoàn 1 slot → còn lại đúng 1.

Kiểm tra dữ liệu thật:

```powershell
npm run audit:slots
```

Lệnh này chỉ đọc và báo cáo: đăng ký trùng, lớp bị oversell thật sự, và các lớp
có cột sĩ số lệch so với số đăng ký thực tế.

## 7. Hành vi khi Redis gặp sự cố

Thiết kế **fail-open**:

- Redis chết → `getRedis()` trả `null`; bộ đếm và cache bị bỏ qua, request đi
  thẳng vào transaction DB.
- `UPDATE` có điều kiện + unique index + trigger vẫn bảo đảm **không oversell**.
- Rate limit/admission cũng bỏ qua (chấp nhận tải cao hơn) thay vì chặn oan.
- Khóa 2 tab ở Gateway không còn hiệu lực; DB vẫn chặn trùng lớp/oversell, nhưng
  trường hợp hai tab đăng ký hai node khác nhau có thể lọt qua kiểm tra trùng
  lịch (đánh đổi đã biết).

Đánh đổi: khi Redis chết, tải lên Neon tăng, nhưng **tính đúng đắn dữ liệu không
bị ảnh hưởng**.

## 8. Tinh chỉnh

| Biến | Khi nào tăng/giảm |
|---|---|
| `REGISTER_MAX_INFLIGHT` | Tăng nếu Neon còn dư sức; giảm nếu thấy timeout |
| `REGISTER_RATE_LIMIT` | Giảm khi mở đăng ký để chống spam |
| `PG_POOL_MAX` | Giữ nhỏ (5–10/pool) với Neon; nhớ nhân với **23 pool** (Sync dùng biến riêng) |
| `PG_POOL_MAX_SYNC` | Pool riêng của Sync Service; mặc định `5`, thường không cần đổi |
| `SLOT_RECONCILE_INTERVAL_MS` | Giảm nếu cần bộ đếm bám DB nhanh hơn |
| `READ_CACHE_TTL_SEC` | Tăng nếu chấp nhận sĩ số hiển thị cũ hơn |
| `SLOT_COUNTER_TTL_SEC` | Đủ dài hơn thời gian mở đăng ký |

## 9. Lưu ý

- Bộ đếm Redis chỉ là "vé vào cửa"; **DB luôn là nguồn sự thật**.
- `slotReconciler` chạy lúc khởi động và mỗi `SLOT_RECONCILE_INTERVAL_MS`
  (mặc định 60 giây), ghi lại `slot:avail` cho **các lớp đang mở** từ
  `si_so_con_lai`. Lớp đã đóng không được làm mới; key cũ tự hết hạn theo TTL.
- Job đối soát tự sửa lệch do Redis restart hoặc request lỗi giữa chừng.
- Không chạy migration trên dữ liệu thật khi chưa sao lưu.

## 10. Liên quan: Lost Update và Deadlock

Sau khi đã chống oversell, tầng ghi còn xử lý hai lỗi đồng thời:

- **Lost Update**: ghi tương đối, cột `version` + trigger, compare-and-set trạng
  thái đăng ký.
- **Deadlock**: khóa theo thứ tự cố định và retry khi PostgreSQL báo
  `40P01` / `40001` / `55P03`.

Chi tiết và cách kiểm chứng: xem
[`CHONG_LOST_UPDATE_DEADLOCK.md`](./CHONG_LOST_UPDATE_DEADLOCK.md).

```powershell
npm run migrate:reg        # thêm cột/trigger (idempotent)
npm run audit:concurrency  # kiểm tra cấu trúc DB
npm run verify:locks       # kiểm chứng Lost Update bằng transaction thật
npm run verify:tab-lock    # kiểm chứng khóa khi 1 tài khoản mở 2 tab
npm run test:reg           # unit test retry deadlock
```
