# Chống bán quá slot (overselling) và nghẽn NeonDB khi traffic cao

Tài liệu này giải thích vấn đề và các thay đổi đã áp dụng cho luồng đăng ký học phần.

## 1. Hiện tượng

- Nhiều sinh viên cùng bấm đăng ký **slot cuối cùng** → có nguy cơ bán quá sĩ số.
- Vào giờ mở đăng ký, hàng nghìn request dồn vào NeonDB cùng lúc → truy vấn chậm, timeout, pool kết nối cạn, một số request treo.

## 2. Nguyên nhân

1. **Kiểm tra rồi mới ghi (TOCTOU)**: chương trình đọc sĩ số, kiểm tra còn chỗ, sau đó mới ghi. Hai request đọc cùng lúc đều thấy "còn chỗ".
2. **Fan-out quá lớn mỗi lần đăng ký**: Gateway cũ tải **toàn bộ lớp của cả 3 node** rồi mới tìm 1 lớp. Mỗi request đăng ký sinh ra 6 truy vấn danh sách nặng (có `json_agg`) + gọi Evaluate Service + gọi node đích.
3. **Tranh chấp row lock**: hàng nghìn transaction cùng `UPDATE` một dòng `lop_hoc_phan`, tạo hàng đợi dài trên Neon.
4. **Connection storm**: mỗi process mở pool không giới hạn, cộng thêm timeout mặc định rất lớn.
5. **Double-submit**: cùng một sinh viên bấm/gửi lại nhiều lần tạo hai đăng ký song song (kiểm tra trùng cũng là đọc-rồi-ghi).

## 3. Giải pháp nhiều lớp

### Lớp 1 — Redis: bộ đếm slot nguyên tử

Mỗi lớp có một bộ đếm trên Redis:

- `slot:avail:{ma_lop}` — số slot còn lại.
- `slot:holders:{ma_lop}` — tập sinh viên đang giữ slot.

Script Lua `RESERVE` kiểm tra và trừ bộ đếm trong **một thao tác nguyên tử**:

- 50 sinh viên tranh 3 slot → đúng 3 người nhận `reserved`, 47 người nhận `full`.
- Người đã giữ slot nhận `already`, không bị trừ hai lần.
- Chỉ người nhận `reserved` mới đi tiếp vào transaction Neon; người nhận `full` bị từ chối trong ~1ms.

Nếu transaction DB thất bại, hệ thống **hoàn vé** (`RELEASE`). Khi sinh viên hủy, slot được cộng lại đúng một lần.

### Lớp 2 — Gateway: chặn sớm, giới hạn tần suất, load shedding

- Trước khi gọi Evaluate Service / node, Gateway đọc `slot:avail:{ma_lop}`. Nếu bằng 0 → trả `409 CLASS_FULL` ngay.
- Rate limit theo sinh viên (mặc định 5 lần/10 giây cho đăng ký, 10 lần/10 giây cho hủy/xác nhận).
- Giới hạn số request ghi xử lý đồng thời (mặc định 200). Vượt ngưỡng → `503` ngay, không để tất cả cùng chờ Neon.
- Chỉ lấy **đúng lớp đích** qua endpoint nhẹ `GET /api/registration/classes/:ma_lop` và cache metadata ở Redis, thay vì tải toàn bộ danh sách lớp.

### Lớp 3 — Cache đọc

- Danh sách lớp và lớp của sinh viên được cache Redis TTL ngắn (mặc định 2 giây), tự động xóa khi có ghi.
- Có cơ chế "single flight" trong mỗi process: cache miss đồng thời chỉ chạy **một** truy vấn DB.

### Lớp 4 — PostgreSQL là chốt chặn cuối

- `UPDATE lop_hoc_phan ... WHERE si_so_con_lai > 0 AND si_so_da_dang_ky < si_so_toi_da` — atomic, không thể vượt sĩ số.
- Unique index `uq_dang_ky_active_sv_lop` trên `(ma_sv, ma_lop)` cho các đăng ký `PENDING/CONFIRMED` — chặn double-submit ở tầng DB.
- Trigger `trg_lop_slot_bounds` từ chối mọi cập nhật làm vượt sĩ số hoặc âm.
- `lock_timeout` + `statement_timeout` cho từng transaction, tránh một request chậm giữ kết nối quá lâu.
- Khóa transaction theo mã sinh viên (`pg_advisory_xact_lock`) để tuần tự hóa thao tác của cùng một SV.

### Lớp 5 — Cấu hình pool

- `PG_POOL_MAX` (mặc định 10), có `connectionTimeoutMillis`, `statement_timeout`, `query_timeout`.
- Tổng kết nối tối đa = số process × `PG_POOL_MAX`. Ví dụ 4 service × 10 = 40.

## 4. Các tệp thay đổi

| Tệp | Vai trò |
|---|---|
| `shared/redis.js` | Client Redis dùng chung, timeout, fail-open |
| `registration-service/lib/slotCounter.js` | Lua script giữ/hoàn slot nguyên tử |
| `registration-service/lib/concurrency.js` | Khóa theo SV, timeout transaction, nhận diện lỗi nghẽn |
| `registration-service/lib/classCache.js` | Cache đọc + single flight |
| `registration-service/services/slotReconciler.js` | Đối soát bộ đếm Redis với DB định kỳ |
| `registration-service/controllers/registrationController.js` | Luồng đăng ký/hủy/xác nhận đã tích hợp Redis + DB hardening |
| `registration-service/routes/registrationRoutes.js` | Thêm `GET /classes/:ma_lop` |
| `registration-service/migrations/002_concurrency_safety.sql` | Unique index + trigger chống oversell |
| `registration-service/migrate.js` | Chạy migration cho Node DB |
| `auth-service/lib/guards.js` | Rate limit + admission control |
| `auth-service/server.js` | Chặn sớm lớp đầy, định tuyến lớp nhanh, health Redis |
| `.env.example` | Bổ sung biến Redis/timeout/pool |
| `scripts/verify-slot-lock.js` | Kiểm chứng bộ đếm slot bằng request đồng thời (chỉ Redis) |
| `scripts/audit-slots.js` | Audit dữ liệu đăng ký trên 3 Node DB (chỉ đọc) |
| `scripts/fix-slots.js` | Sửa dữ liệu trùng/lệch sĩ số (mặc định dry-run) |

## 5. Cách bật

1. Thêm vào `.env`:

   ```dotenv
   UPSTASH_REDIS_URL=rediss://default:...@....upstash.io:6379
   REDIS_ENABLED=true
   ```

2. Cài dependency (root đã cài, chạy lại nếu cần):

   ```powershell
   npm install
   npm install --prefix auth-service
   npm install --prefix registration-service
   ```

3. Áp dụng migration chống oversell cho cả 3 Node DB:

   ```powershell
   npm run migrate:reg
   ```

   Script sẽ dừng và liệt kê nếu phát hiện đăng ký trùng đang còn hiệu lực. Khi đó:

   ```powershell
   npm run audit:slots       # xem đăng ký trùng / oversell / lệch sĩ số
   npm run fix:slots         # chạy thử, không ghi
   npm run fix:slots:apply   # ghi thật: hủy bản trùng + tính lại sĩ số
   npm run migrate:reg       # chạy lại migration
   ```

4. Khởi động như cũ:

   ```powershell
   npm start
   ```

5. Kiểm tra:

   - `GET http://localhost:3001/health` → trường `redis.ready = true`.
   - `GET http://localhost:3000/api/health` → trường `redis.ready = true`.

## 6. Kiểm chứng nhanh

```powershell
npm run verify:slot
```

Script chạy 50 request đồng thời vào bộ đếm 3 slot (chỉ dùng Redis, không ghi DB) và in ra đúng 3 người thắng.

Kiểm tra dữ liệu thật:

```powershell
npm run audit:slots
```

Lệnh này chỉ đọc và báo cáo: đăng ký trùng, lớp bị oversell thật sự, và các lớp có cột sĩ số lệch so với số đăng ký thực tế.

## 7. Hành vi khi Redis gặp sự cố

Thiết kế **fail-open**:

- Redis chết → bỏ qua bộ đếm, request đi thẳng vào transaction DB.
- `UPDATE` có điều kiện + unique index + trigger vẫn đảm bảo **không oversell**.
- Cache tự động bỏ qua, đọc thẳng DB.
- Rate limit/admission cũng bỏ qua (chấp nhận tải cao hơn) thay vì chặn người dùng.

Đánh đổi: khi Redis chết, tải lên Neon tăng lại như trước, nhưng tính đúng đắn dữ liệu không bị ảnh hưởng.

## 8. Tinh chỉnh

| Biến | Khi nào tăng/giảm |
|---|---|
| `REGISTER_MAX_INFLIGHT` | Tăng nếu Neon còn dư sức; giảm nếu thấy timeout |
| `REGISTER_RATE_LIMIT` | Giảm khi mở đăng ký để chống spam |
| `PG_POOL_MAX` | Giữ nhỏ (5–10/process) với Neon |
| `SLOT_RECONCILE_INTERVAL_MS` | Giảm nếu cần bộ đếm chính xác hơn sau hủy |
| `READ_CACHE_TTL_SEC` | Tăng nếu chấp nhận sĩ số hiển thị cũ hơn |

## 9. Lưu ý

- Bộ đếm Redis chỉ là "vé vào cửa"; **DB luôn là nguồn sự thật**.
- Job đối soát chạy mỗi 60 giây, tự sửa lệch do Redis restart hoặc request lỗi giữa chừng.
- Không chạy migration trên dữ liệu thật khi chưa sao lưu. File SQL có sẵn câu kiểm tra dữ liệu trùng ở đầu tệp.

## 10. Chống Lost Update và Deadlock

Sau khi đã chống oversell, hệ thống còn xử lý hai lỗi đồng thời ở tầng ghi:

- **Lost Update**: dùng phép ghi tương đối, cột `version` + trigger, và compare-and-set
  trên trạng thái đăng ký.
- **Deadlock**: khóa theo thứ tự cố định (lớp → đăng ký → outbox) và tự retry khi
  PostgreSQL báo `40P01` / `40001` / `55P03`.

Chi tiết và cách kiểm chứng: xem [`CHONG_LOST_UPDATE_DEADLOCK.md`](./CHONG_LOST_UPDATE_DEADLOCK.md).

```powershell
npm run migrate:reg        # thêm cột/trigger (idempotent)
npm run audit:concurrency  # kiểm tra cấu trúc DB
npm run verify:locks       # kiểm chứng lost update bằng transaction thật
npm run verify:tab-lock    # kiểm chứng khóa khi 1 tài khoản mở 2 tab
npm run test:reg           # unit test retry deadlock
```
