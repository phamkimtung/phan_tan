# Điều kiện tiên quyết khi đăng ký học phần

Tài liệu này mô tả cách hệ thống **chỉ cho đăng ký những môn mà sinh viên đã đạt đủ
điều kiện tiên quyết**, gồm cả kiểm tra ở server (chốt chặn cuối) và hiển thị trên giao diện.

## 1. Mục tiêu

- Sinh viên **không thể** đăng ký lớp của môn `X` nếu chưa đạt môn tiên quyết theo quy định.
- Hỗ trợ hai loại điều kiện:
  - **`TIEN_QUYET`** — phải đã học và đạt môn tiên quyết với điểm `>= diem_toi_thieu`.
  - **`SONG_HANH`** — được phép học song hành nếu đang đăng ký môn tiên quyết
    **cùng học kỳ và cùng năm học** với môn đang xét.
- Không tin tưởng client: dù người dùng sửa HTML/JS hay gọi API trực tiếp, server vẫn
  kiểm tra lại trước khi ghi.
- Khi không kiểm tra được (Evaluate Service lỗi/timeout): **fail-closed** — từ chối đăng ký
  thay vì ghi liều.

## 2. Dữ liệu

Hai bảng nằm ở **Shared DB**:

```sql
dieu_kien_tien_quyet(
    ma_mon,            -- môn đang xét
    ma_mon_tien_quyet, -- môn tiên quyết
    loai,              -- 'TIEN_QUYET' | 'SONG_HANH'
    diem_toi_thieu,    -- ngưỡng điểm đạt (0..10)
    ghi_chu
)

ket_qua_hoc_tap(
    ma_sv, ma_mon, ma_lop,
    diem_so, trang_thai -- 'DAT' | 'KHONG_DAT'
)
```

Dữ liệu minh hoạ đang có:

| Môn đang xét | Môn tiên quyết | Loại | Ngưỡng |
|---|---|---|---|
| CNTT201 | CNTT101 | TIEN_QUYET | 5.0 |
| KT101 | CNTT101 | SONG_HANH | 4.0 |
| CNTT201 | KT101 | SONG_HANH | 4.0 |
| CK101 | CNTT101 | TIEN_QUYET | 4.0 |
| DTVT101 | CNTT101 | TIEN_QUYET | 5.0 |

## 3. Logic kiểm tra

Nằm ở `evaluate-service/services/prerequisiteService.js`.

Một điều kiện được coi là **đạt** khi:

1. Có kết quả học tập môn tiên quyết với `trang_thai = 'DAT'` **và**
   `diem_so >= diem_toi_thieu`; **hoặc**
2. `loai = 'SONG_HANH'` và sinh viên đang có đăng ký (`PENDING`/`CONFIRMED`) môn tiên quyết
   trong đúng `hoc_ky` + `nam_hoc` của môn đang xét.

Môn không có dòng nào trong `dieu_kien_tien_quyet` → không bị chặn.

Các hàm chính:

| Hàm | Vai trò |
|---|---|
| `isRequirementMet(requirement, activeRegistrations, target)` | Quyết định một điều kiện đạt/chưa đạt |
| `findUnmetPrerequisites(...)` | Lọc ra các điều kiện chưa đạt |
| `describeRequirement(...)` | Trả chi tiết cho UI: mã môn, tên, ngưỡng, điểm hiện tại, đã đạt chưa |
| `checkPrerequisites(pool, input)` | Kiểm tra **một** môn (dùng khi đăng ký/xác nhận) |
| `checkPrerequisitesBatch(pool, input)` | Kiểm tra **nhiều** môn bằng **một query** (dùng cho UI) |

## 4. Luồng đăng ký (server là chốt chặn cuối)

```
Browser
  │  POST /api/registration/register { ma_lop }
  ▼
Gateway (auth-service)
  ├─ khóa theo tài khoản (chống 2 tab)
  ├─ đọc my-classes đủ 3 node (fail-closed nếu node sập)
  ├─ resolveTargetClass(ma_lop)          → biết ma_mon / hoc_ky / nam_hoc
  ├─ POST evaluate /prerequisites/check  → { eligible, error }
  │     ├─ eligible = false → 400 PREREQUISITE_NOT_MET (không ghi gì)
  │     └─ timeout/lỗi       → 503/504 (không ghi gì)
  ├─ kiểm tra trùng lịch
  └─ gọi Node khoa ghi đăng ký
```

`POST /api/registration/confirm-all` cũng kiểm tra lại toàn bộ học phần đang giữ chỗ
trước khi xác nhận — vì điểm/đăng ký song hành có thể thay đổi giữa lúc giữ chỗ và lúc xác nhận.

Khi bị chặn, response:

```json
{
  "error": "Chưa đủ điều kiện tiên quyết: Lập trình căn bản (cần >= 5.0; điểm hiện tại 2.0).",
  "code": "PREREQUISITE_NOT_MET"
}
```

## 5. Hiển thị trên giao diện

### 5.1. API batch

`GET /api/registration/prerequisites` (Gateway) trả trạng thái của tất cả môn đang mở:

```json
{
  "hoc_ky": "HK1",
  "nam_hoc": "2026-2027",
  "subjects": {
    "CNTT201": {
      "eligible": false,
      "error": "Chưa đủ điều kiện tiên quyết: ...",
      "requirements": [
        {
          "ma_mon": "CNTT101",
          "ten_mon": "Lập trình căn bản",
          "loai": "TIEN_QUYET",
          "diem_toi_thieu": 5,
          "diem_so": 2,
          "diem_cao_nhat": 2,
          "trang_thai": "KHONG_DAT",
          "dat": false
        }
      ]
    }
  }
}
```

Chỉ những môn **thực sự có điều kiện tiên quyết** mới xuất hiện trong `subjects`.

Cách Gateway lấy dữ liệu:

1. Lấy đợt đang mở (`DANG_MO`, nếu không có thì đợt mới nhất) từ Shared DB.
2. Lấy danh sách lớp đang mở từ **3 node** và `my-classes` của sinh viên từ **3 node**.
   - Nếu bất kỳ node nào lỗi → `503 PREREQUISITE_LOOKUP_INCOMPLETE` (không đoán bừa).
3. Gửi **một** request batch sang Evaluate Service, kèm `active_registrations`
   (để xét `SONG_HANH`).
4. Trả map theo `ma_mon` cho frontend.

Timeout riêng cho bước này: `PREREQUISITE_TIMEOUT_MS=3000`.

### 5.2. Bảng lớp học phần

`frontend/registration.html` có thêm cột **Tiên quyết**:

- `—` — môn không có điều kiện tiên quyết.
- **Đủ ĐK** (xanh) — hover để xem chi tiết điều kiện đã đạt.
- **Thiếu ĐK** (đỏ) + lý do — nút **Đăng ký** bị khoá, nhãn đổi thành `Thiếu ĐK`.

Nếu API batch lỗi, giao diện không khoá nút (để không chặn oan khi mạng lỗi);
server vẫn kiểm tra lại và trả `400 PREREQUISITE_NOT_MET` nếu thực sự thiếu điều kiện.

### 5.3. Đồng bộ sau thao tác

Sau khi đăng ký/huỷ/xác nhận, `loadRegistrationData()` được gọi lại nên trạng thái
`SONG_HANH` được cập nhật ngay (ví dụ đăng ký KT101 làm CNTT201 chuyển từ *Thiếu ĐK*
sang *Đủ ĐK*).

## 6. Điểm quan trọng về tính đúng đắn

| Tình huống | Hành vi |
|---|---|
| Sinh viên chưa đạt môn tiên quyết | `400 PREREQUISITE_NOT_MET`, không ghi gì |
| Điểm vừa được sửa xuống dưới ngưỡng | Lần đăng ký/xác nhận sau bị chặn (kiểm tra lại mỗi lần) |
| Đang học song hành đúng kỳ | Được phép đăng ký môn phụ thuộc |
| Đăng ký song hành sai học kỳ/năm học | Bị chặn |
| Evaluate Service timeout/lỗi | `503`/`504`, **không ghi** (fail-closed) |
| Một node khoa sập | `503 PREREQUISITE_LOOKUP_INCOMPLETE` ở API hiển thị; đăng ký cũng bị chặn |
| Môn không có điều kiện tiên quyết | Không bị ảnh hưởng |
| Client sửa JS để bỏ khoá nút | Server vẫn kiểm tra và từ chối |

## 7. Kiểm chứng

```powershell
npm run test:evaluate    # unit test logic + batch (12 test)
npm run audit:prereq     # audit dữ liệu thật trên Neon (chỉ đọc)
npm run test:auth        # không hồi quy timeout/circuit breaker
npm run test:reg         # không hồi quy retry deadlock
```

`npm run audit:prereq` in ra:

- Danh sách điều kiện tiên quyết và ngưỡng điểm.
- Kết quả học tập đã ghi.
- Các lớp đang mở thuộc môn cần điều kiện.
- Với `SV001`, `SV002`, `SV003`: đủ hay chưa đủ điều kiện cho từng lớp.

### Kịch bản demo

1. Đăng nhập `sv001` / `123456`, mở trang đăng ký.
   - Lớp `L-CNTT201-01`, `L-KT101-01`, `L-CK101-01` hiện **Thiếu ĐK**, nút bị khoá.
2. Đăng nhập `gv001` / `123456`, chấm lại `CNTT101` cho `SV001` **>= 5.0**.
3. Quay lại `sv001`: `CK101` và `KT101` chuyển **Đủ ĐK** (ngưỡng 4.0).
4. Đăng ký `KT101` (đang giữ chỗ) → `CNTT201` chuyển **Đủ ĐK** nhờ điều kiện `SONG_HANH`.
5. Thử gọi thẳng API đăng ký khi chưa đủ điều kiện → nhận `400` với
   `code = PREREQUISITE_NOT_MET`, sĩ số/lớp đã đăng ký không đổi.

## 8. Cấu hình

```env
# Timeout gọi Evaluate Service nói chung
EVALUATE_TIMEOUT_MS=2000
# Hạn riêng cho kiểm tra tiên quyết (một môn hoặc batch)
PREREQUISITE_TIMEOUT_MS=3000
```

Lưu ý: `PREREQUISITE_TIMEOUT_MS` phải nhỏ hơn `GATEWAY_REQUEST_TIMEOUT_MS` để còn
thời gian trả lỗi rõ ràng cho người dùng.

## 9. File liên quan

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
