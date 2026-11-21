# Điều kiện tiên quyết khi đăng ký học phần

Tài liệu này mô tả cách hệ thống **chỉ cho đăng ký những môn mà sinh viên đã đạt đủ
điều kiện tiên quyết**, gồm kiểm tra ở server (chốt chặn cuối) và hiển thị trên giao diện.

## 1. Mục tiêu

- Sinh viên **không thể** đăng ký lớp của môn `X` nếu chưa đạt môn tiên quyết theo quy định.
- Hỗ trợ hai loại điều kiện:
  - **`TIEN_QUYET`** — phải đã học và đạt môn tiên quyết với điểm `>= diem_toi_thieu`.
  - **`SONG_HANH`** — được phép học song hành nếu đang đăng ký môn tiên quyết
    **cùng học kỳ và cùng năm học** với môn đang xét.
- Không tin tưởng client: dù người dùng sửa HTML/JS hay gọi API trực tiếp, server vẫn
  kiểm tra lại trước khi ghi.
- Khi không kiểm tra được (Evaluate Service lỗi/timeout): **fail-closed** — từ chối
  đăng ký thay vì ghi liều.

## 2. Dữ liệu thật trong Shared DB

Hai bảng nằm ở **Shared DB**:

```sql
dieu_kien_tien_quyet(
    ma_mon,            -- môn đang xét
    ma_mon_tien_quyet, -- môn tiên quyết
    loai,              -- 'TIEN_QUYET' | 'SONG_HANH'
    diem_toi_thieu,    -- ngưỡng điểm đạt
    ghi_chu
)

ket_qua_hoc_tap(
    ma_sv, ma_mon, ma_lop,
    diem_so, trang_thai -- 'DAT' | 'KHONG_DAT'
)
```

### 2.1. Năm điều kiện hiện có

Kết quả `npm run audit:prereq`:

| Môn đang xét | Môn tiên quyết | Loại | Ngưỡng |
|---|---|---|---:|
| `CK101` — Cơ học kỹ thuật | `CNTT101` — Lập trình căn bản | `TIEN_QUYET` | 4.0 |
| `CNTT201` — Cấu trúc dữ liệu & Giải thuật | `CNTT101` — Lập trình căn bản | `TIEN_QUYET` | 5.0 |
| `CNTT201` — Cấu trúc dữ liệu & Giải thuật | `KT101` — Nguyên lý kế toán | `SONG_HANH` | 4.0 |
| `DTVT101` — Mạch điện tử cơ bản | `CNTT101` — Lập trình căn bản | `TIEN_QUYET` | 5.0 |
| `KT101` — Nguyên lý kế toán | `CNTT101` — Lập trình căn bản | `SONG_HANH` | 4.0 |

### 2.2. Kết quả học tập liên quan

Audit hiện có **16** dòng `ket_qua_hoc_tap`:

| Sinh viên | Môn | Lớp | Điểm | Trạng thái |
|---|---|---|---:|---|
| `SV001` | `CNTT101` | `L-CNTT101-01` | 2.0 | `KHONG_DAT` |
| `SV001` | `KT101` | `L-KT101-01` | 3.0 | `KHONG_DAT` |
| `SV004` | `CNTT101` | `LOP_TQ_01` | 8.5 | `DAT` |
| `SV004` | `KT101` | `LHP_KT_01` | 2.0 | `KHONG_DAT` |
| `SV005` | `CNTT101` | `LOP_TQ_01` | 8.5 | `DAT` |
| `SV006` | `CNTT101` | `LOP_TQ_01` | 8.5 | `DAT` |
| `SV007` | `CNTT101` | `LOP_TQ_01` | 8.5 | `DAT` |
| `SV008` | `CNTT101` | `LOP_TQ_01` | 8.5 | `DAT` |
| `SV009` | `CNTT101` | `LOP_101` | 8.0 | `DAT` |
| `SV2025001` | `CNTT101` | `LHP_CNTT_01` | 2.1 | `KHONG_DAT` |
| `SV2025001` | `CNTT101` | `L-CNTT101-01` | 8.5 | `DAT` |
| `SV2025001` | `KT101` | `L-KT101-01` | 7.0 | `DAT` |
| `SV2025001` | `KT101` | `LHP_KT_01` | 2.0 | `KHONG_DAT` |
| `SV2025002` | `CNTT101` | `L-CNTT101-01` | 6.5 | `DAT` |
| `SV2025003` | `KT101` | `L-KT101-01` | 5.0 | `DAT` |
| `SV2025004` | `CK101` | `L-CK101-01` | 8.0 | `DAT` |

`SV002` và `SV003` chưa có kết quả học tập nào.

### 2.3. Lớp đang mở thuộc môn cần điều kiện

| Node | Mã lớp | Môn | Học kỳ / năm học | Trạng thái |
|---|---|---|---|---|
| CNTT | `L-CNTT201-01` | `CNTT201` | HK1 / 2026-2027 | `MO` |
| KT | `L-KT101-01` | `KT101` | HK1 / 2026-2027 | `MO` |
| KT | `LHP_KT_01` | `KT101` | HK1 / 2026-2027 | `MO` |
| CK | `L-CK101-01` | `CK101` | HK1 / 2026-2027 | `MO` |
| CK | `LHP_CK_01` | `CK101` | HK1 / 2026-2027 | `MO` |

`DTVT101` có điều kiện tiên quyết nhưng hiện **không có lớp đang mở**, nên không
xuất hiện trên giao diện đăng ký.

## 3. Logic kiểm tra

Nằm ở `evaluate-service/services/prerequisiteService.js`.

### 3.1. Một điều kiện được coi là đạt khi

1. Có kết quả học tập môn tiên quyết với `trang_thai = 'DAT'` **và**
   `diem_so >= diem_toi_thieu`; **hoặc**
2. `loai = 'SONG_HANH'` và sinh viên đang có đăng ký (`PENDING`/`CONFIRMED`) môn
   tiên quyết trong đúng `hoc_ky` + `nam_hoc` của môn đang xét.

Môn không có dòng nào trong `dieu_kien_tien_quyet` → không bị chặn.

### 3.2. Cách lấy điểm

Điểm được gom theo `(ma_sv, ma_mon)` từ `ket_qua_hoc_tap` (một query cho
toàn bộ môn của sinh viên, sau đó cache lại):

- `diem_so` = điểm cao nhất trong các dòng có `trang_thai = 'DAT'`;
- `diem_cao_nhat` = điểm cao nhất trong **mọi** dòng;
- `trang_thai = 'DAT'` nếu có **ít nhất một** dòng `DAT`.

Hệ quả cần biết:

- Nếu sinh viên có một dòng `DAT` nhưng điểm dưới ngưỡng, điều kiện vẫn **không đạt**
  (vì `diem_so < diem_toi_thieu`).
- Nếu không có dòng `DAT` nào, `diem_so = null`; thông báo lỗi dùng
  `diem_cao_nhat` để hiển thị "điểm hiện tại" hoặc "chưa có điểm".

### 3.3. Các hàm chính

| Hàm | Vai trò |
|---|---|
| `isRequirementMet(requirement, activeRegistrations, target)` | Quyết định một điều kiện đạt/chưa đạt |
| `findUnmetPrerequisites(...)` | Lọc ra các điều kiện chưa đạt |
| `describeRequirement(...)` | Trả chi tiết cho UI: mã môn, tên, ngưỡng, điểm, đã đạt chưa |
| `checkPrerequisites(pool, input)` | Kiểm tra **một** môn (dùng khi đăng ký/xác nhận) |
| `checkPrerequisitesBatch(pool, input)` | Kiểm tra **nhiều** môn trong một lần nạp catalog + điểm |

`checkPrerequisites` yêu cầu đủ `ma_sv`, `ma_mon`, `hoc_ky`, `nam_hoc` (chuỗi không rỗng),
nếu thiếu trả lỗi `400`.

`checkPrerequisitesBatch`:

- bắt buộc `ma_sv`;
- tối đa **100** môn mỗi lần;
- mỗi `target` phải có `ma_mon`;
- tự bỏ trùng theo `ma_mon` (giữ học kỳ/năm học của lần xuất hiện đầu tiên);
- trả kết quả cho **mọi** target, kể cả môn không có điều kiện (mảng `requirements` rỗng).

### 3.4. Cache khi mùa đăng ký cao điểm

`services/prerequisiteCache.js` cache catalog quy tắc (mặc định 300 giây) và
điểm của từng sinh viên (mặc định 60 giây) trong RAM + Redis. Nhờ vậy nhiều
lần check của cùng một sinh viên không tạo thêm query Shared DB. Khi giảng
viên lưu điểm, `saveGrade` xóa cache của sinh viên đó ngay. Nếu Shared DB lỗi,
Evaluate dùng bản cache cũ tối đa `PREREQ_CACHE_STALE_IF_ERROR_SEC` giây rồi
mới fail-closed. Tắt cache để debug bằng `PREREQ_CACHE_ENABLED=false`.

## 4. Luồng đăng ký (server là chốt chặn cuối)

```text
Browser
  │  POST /api/registration/register { ma_lop }
  ▼
Gateway (auth-service)
  ├─ rate limit + admission + khóa theo tài khoản (chống 2 tab)
  ├─ isProbablyFull(ma_lop)              → 409 CLASS_FULL nếu Redis báo hết chỗ
  ├─ đọc my-classes đủ 3 node            → 503 NODE_UNAVAILABLE nếu node sập
  ├─ resolveTargetClass(ma_lop)          → biết ma_mon / hoc_ky / nam_hoc
  ├─ POST evaluate /prerequisites/check  → { eligible, error }
  │     ├─ eligible = false → 400 PREREQUISITE_NOT_MET (không ghi gì)
  │     └─ timeout/lỗi       → 504/503 (không ghi gì)
  ├─ kiểm tra trùng lịch
  └─ gọi Node khoa ghi đăng ký
```

`POST /api/registration/confirm-all` cũng kiểm tra lại **toàn bộ** học phần đang giữ chỗ
trước khi xác nhận — vì điểm/đăng ký song hành có thể thay đổi giữa lúc giữ chỗ và lúc xác nhận.

Khi bị chặn, response:

```json
{
  "error": "Chưa đủ điều kiện tiên quyết: Lập trình căn bản (cần >= 5.0; điểm hiện tại 2.0); Nguyên lý kế toán (cần >= 4.0; điểm hiện tại 3.0).",
  "code": "PREREQUISITE_NOT_MET"
}
```

Lưu ý: Gateway gọi Evaluate với `timeoutMs = PREREQUISITE_TIMEOUT_MS` (mặc định 3000 ms),
ghi đè timeout Evaluate mặc định 2000 ms. Nếu không gọi được Evaluate, thao tác ghi
**không được thực hiện**.

## 5. Hiển thị trên giao diện

### 5.1. API batch

`GET /api/registration/prerequisites` (Gateway) trả trạng thái của các môn đang mở
**có điều kiện tiên quyết**:

```json
{
  "hoc_ky": "HK1",
  "nam_hoc": "2026-2027",
  "subjects": {
    "CNTT201": {
      "eligible": false,
      "error": "Chưa đủ điều kiện tiên quyết: Lập trình căn bản (cần >= 5.0; điểm hiện tại 2.0); Nguyên lý kế toán (cần >= 4.0; điểm hiện tại 3.0).",
      "requirements": [
        {
          "ma_mon": "CNTT101",
          "ten_mon": "Lập trình căn bản",
          "loai": "TIEN_QUYET",
          "diem_toi_thieu": 5,
          "diem_so": null,
          "diem_cao_nhat": 2,
          "trang_thai": null,
          "dat": false
        },
        {
          "ma_mon": "KT101",
          "ten_mon": "Nguyên lý kế toán",
          "loai": "SONG_HANH",
          "diem_toi_thieu": 4,
          "diem_so": null,
          "diem_cao_nhat": 3,
          "trang_thai": null,
          "dat": false
        }
      ]
    }
  }
}
```

Chỉ những môn **thực sự có điều kiện tiên quyết** mới xuất hiện trong `subjects`.
Một môn có điều kiện nhưng không có lớp nào đang mở cũng không xuất hiện.

Cách Gateway lấy dữ liệu:

1. Lấy đợt đang mở (`DANG_MO`, nếu không có thì đợt mới nhất) từ Shared DB.
2. Lấy danh sách lớp đang mở từ **3 node** và `my-classes` của sinh viên từ **3 node**.
   - Nếu bất kỳ node nào lỗi → `503 PREREQUISITE_LOOKUP_INCOMPLETE` (không đoán bừa).
3. Gom mỗi `ma_mon` một target, kèm `hoc_ky`/`nam_hoc` của lớp (fallback về đợt đăng ký).
4. Gửi **một** request batch sang Evaluate, kèm `active_registrations`
   (để xét `SONG_HANH`).
5. Lọc bỏ môn không có `requirements`, trả map theo `ma_mon` cho frontend.

### 5.2. Bảng lớp học phần

`frontend/js/dashboard.js` render cột **Tiên quyết**:

- `—` — môn không có điều kiện tiên quyết.
- **Đủ ĐK** (xanh) — hover để xem chi tiết điều kiện đã đạt.
- **Thiếu ĐK** (đỏ) + lý do — nút **Đăng ký** bị khoá, nhãn đổi thành `Thiếu ĐK`.

Nếu API batch lỗi, giao diện không khoá nút (để không chặn oan khi mạng lỗi);
server vẫn kiểm tra lại và trả `400 PREREQUISITE_NOT_MET` nếu thực sự thiếu điều kiện.

### 5.3. Đồng bộ sau thao tác

Sau khi đăng ký/huỷ/xác nhận, `loadRegistrationData()` được gọi lại nên trạng thái
`SONG_HANH` được cập nhật ngay (ví dụ đăng ký `KT101` làm `CNTT201` chuyển từ
*Thiếu ĐK* sang *Đủ ĐK* nếu điều kiện `TIEN_QUYET` của `CNTT201` đã đạt).

## 6. Điểm quan trọng về tính đúng đắn

| Tình huống | Hành vi |
|---|---|
| Sinh viên chưa đạt môn tiên quyết | `400 PREREQUISITE_NOT_MET`, không ghi gì |
| Điểm vừa được sửa xuống dưới ngưỡng | Lần đăng ký/xác nhận sau bị chặn (kiểm tra lại mỗi lần) |
| Đang học song hành đúng kỳ | Được phép đăng ký môn phụ thuộc |
| Đăng ký song hành sai học kỳ/năm học | Bị chặn |
| Evaluate Service timeout | `504 UPSTREAM_TIMEOUT`, **không ghi** |
| Evaluate Service chết/circuit mở | `503`, **không ghi** |
| Một node khoa sập | API hiển thị `503 PREREQUISITE_LOOKUP_INCOMPLETE`; đăng ký cũng bị chặn |
| Môn không có điều kiện tiên quyết | Không bị ảnh hưởng |
| Client sửa JS để bỏ khoá nút | Server vẫn kiểm tra và từ chối |

## 7. Kết quả audit dữ liệu thật

Chạy:

```powershell
npm run audit:prereq
```

Kết quả lần chạy gần nhất:

- **5** điều kiện tiên quyết.
- **16** kết quả học tập.
- **5** lớp đang mở thuộc môn cần điều kiện.
- Với `SV001`, `SV002`, `SV003`: **tất cả** các lớp trên đều `CHƯA ĐỦ` khi xét
  `active_registrations = []`.

Chi tiết `SV001`:

| Lớp | Môn | Kết quả | Lý do |
|---|---|---|---|
| `L-CNTT201-01` | `CNTT201` | CHƯA ĐỦ | `CNTT101` 2.0 < 5.0; chưa đăng ký `KT101` song hành (điểm 3.0 cũng dưới 4.0) |
| `L-KT101-01` | `KT101` | CHƯA ĐỦ | `CNTT101` 2.0 < 4.0 |
| `LHP_KT_01` | `KT101` | CHƯA ĐỦ | `CNTT101` 2.0 < 4.0 |
| `L-CK101-01` | `CK101` | CHƯA ĐỦ | `CNTT101` 2.0 < 4.0 |
| `LHP_CK_01` | `CK101` | CHƯA ĐỦ | `CNTT101` 2.0 < 4.0 |

`SV002` và `SV003` chưa có điểm nên lý do là "chưa có điểm".

> Audit dùng `active_registrations = []` để kiểm tra điều kiện `TIEN_QUYET`/điểm.
> Trạng thái `SONG_HANH` thực tế còn phụ thuộc các lớp sinh viên đang giữ chỗ.

## 8. Kịch bản demo

1. Đăng nhập `sv001` / `123456`, mở trang đăng ký.
   - `L-CNTT201-01`, `L-KT101-01`, `L-CK101-01` (và các lớp `LHP_*`) hiện
     **Thiếu ĐK**, nút bị khoá.
2. Đăng nhập `gv001` / `123456`, chấm lại `CNTT101` cho `SV001` **>= 5.0**.
3. Quay lại `sv001`:
   - `CK101` và `KT101` chuyển **Đủ ĐK** (ngưỡng 4.0).
   - `CNTT201` vẫn **Thiếu ĐK** vì điều kiện `SONG_HANH` với `KT101` chưa đạt
     (`SV001` có `KT101` 3.0 < 4.0 và chưa đăng ký `KT101`).
4. Đăng ký `KT101` (đang giữ chỗ) → `CNTT201` chuyển **Đủ ĐK** nhờ điều kiện
   `SONG_HANH` cùng học kỳ/năm học.
5. Thử gọi thẳng API đăng ký khi chưa đủ điều kiện → nhận `400` với
   `code = PREREQUISITE_NOT_MET`, sĩ số/lớp đã đăng ký không đổi.

## 9. Cấu hình

```env
# Timeout gọi Evaluate Service nói chung
EVALUATE_TIMEOUT_MS=2000
# Hạn riêng cho kiểm tra tiên quyết (một môn hoặc batch)
PREREQUISITE_TIMEOUT_MS=3000
```

`PREREQUISITE_TIMEOUT_MS` phải nhỏ hơn `GATEWAY_REQUEST_TIMEOUT_MS` để còn thời gian
trả lỗi rõ ràng cho người dùng.

## 10. Kiểm chứng

```powershell
npm run test:evaluate    # 12/12 ĐẠT: logic đạt/chưa đạt, SONG_HANH, batch, grade
npm run audit:prereq     # audit dữ liệu thật trên Neon (chỉ đọc)
npm run test:auth        # 8/8 ĐẠT: timeout/circuit breaker/bulkhead
npm run test:reg         # 7/7 ĐẠT: retry deadlock, khóa Redis
```

## 11. File liên quan

| File | Nội dung |
|---|---|
| `evaluate-service/services/prerequisiteService.js` | Logic đạt/chưa đạt, mô tả điều kiện, kiểm tra đơn + batch |
| `evaluate-service/server.js` | `POST /api/evaluate/prerequisites/check`, `.../check-batch` |
| `auth-service/server.js` | Gọi kiểm tra khi đăng ký/xác nhận, `GET /api/registration/prerequisites` |
| `frontend/js/dashboard.js` | Tải trạng thái batch, render cột Tiên quyết, khoá nút |
| `frontend/registration.html` | Cột **Tiên quyết** trong bảng lớp mở |
| `frontend/css/style.css` | Kiểu hiển thị lý do thiếu điều kiện |
| `scripts/audit-prerequisites.js` | Audit dữ liệu điều kiện tiên quyết |
| `evaluate-service/tests/prerequisiteService.test.js` | Unit test logic + batch |
