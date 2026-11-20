# Evaluate Service

Dịch vụ chấm điểm và kiểm tra điều kiện tiên quyết cho XLink. Service chạy nội bộ
ở port `3004`; API Gateway xác thực người dùng rồi mới gọi service này. Không mở
trực tiếp ra Internet.

## 1. Vai trò

- Liệt kê sinh viên/lớp đã xác nhận đăng ký để giảng viên chấm điểm.
- Lưu/sửa điểm 0–10 (tối đa một chữ số thập phân) vào `ket_qua_hoc_tap` trên
  Shared DB.
- Xác định `DAT` / `KHONG_DAT` theo ngưỡng **4.0**.
- Kiểm tra điều kiện tiên quyết `TIEN_QUYET` và `SONG_HANH` trước khi đăng ký/
  xác nhận.
- Trả lỗi rõ ràng để Gateway fail-closed khi không kiểm tra được.

## 2. API

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/health` | Shared DB + 3 Node DB, dò song song có timeout |
| `GET` | `/health/live` | Liveness process, không phụ thuộc DB |
| `GET` | `/api/evaluate/students` | Sinh viên đã xác nhận + số môn có thể chấm |
| `GET` | `/api/evaluate/students/:ma_sv/prerequisite-courses` | Các lớp môn tiên quyết của một sinh viên |
| `GET` | `/api/evaluate/grades` | Roster lớp đã xác nhận + điểm hiện có |
| `POST` | `/api/evaluate/grades` | Lưu/sửa điểm |
| `POST` | `/api/evaluate/prerequisites/check` | Kiểm tra **một** môn |
| `POST` | `/api/evaluate/prerequisites/check-batch` | Kiểm tra **nhiều** môn trong một lần (cache-backed) |

### 2.1. `POST /api/evaluate/prerequisites/check`

Body:

```json
{
  "ma_sv": "SV001",
  "ma_mon": "CNTT201",
  "hoc_ky": "HK1",
  "nam_hoc": "2026-2027",
  "active_registrations": [
    { "ma_mon": "KT101", "hoc_ky": "HK1", "nam_hoc": "2026-2027" }
  ]
}
```

Response:

```json
{
  "eligible": false,
  "error": "Chưa đủ điều kiện tiên quyết: Lập trình căn bản (cần >= 5.0; điểm hiện tại 2.0)."
}
```

- `ma_sv`, `ma_mon`, `hoc_ky`, `nam_hoc` là bắt buộc; thiếu → `400`.
- Môn không có dòng trong `dieu_kien_tien_quyet` → `eligible: true`, `error: null`.

### 2.2. `POST /api/evaluate/prerequisites/check-batch`

Body:

```json
{
  "ma_sv": "SV001",
  "targets": [
    { "ma_mon": "CNTT201", "hoc_ky": "HK1", "nam_hoc": "2026-2027" },
    { "ma_mon": "KT101", "hoc_ky": "HK1", "nam_hoc": "2026-2027" }
  ],
  "active_registrations": [
    { "ma_mon": "CNTT101", "hoc_ky": "HK1", "nam_hoc": "2026-2027" }
  ]
}
```

Response:

```json
{
  "results": {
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

- Tối đa **100 môn** mỗi lần; vượt → `400`.
- Mỗi môn chỉ xử lý một lần (theo `ma_mon`).
- `targets` rỗng → `{ "results": {} }`.

### 2.3. Chấm điểm

`POST /api/evaluate/grades`

```json
{
  "ma_sv": "SV001",
  "ma_lop": "L-CNTT101-01",
  "diem_so": 8.5
}
```

Response:

```json
{
  "ok": true,
  "diem_so": 8.5,
  "trang_thai": "DAT",
  "message": "Đã lưu điểm 8.5 cho sinh viên SV001."
}
```

Quy tắc:

- Điểm từ `0` đến `10`, tối đa một chữ số thập phân; sai → `400`.
- Chỉ chấm được lớp mà sinh viên đã **xác nhận** (`CONFIRMED`).
- Chỉ chấm môn đang là **môn tiên quyết** của một môn khác trong
  `dieu_kien_tien_quyet`.
- Không tìm thấy đăng ký → `404`; dữ liệu lớp trùng giữa các Node → `409`.
- `diem_so >= 4.0` → `DAT`; ngược lại → `KHONG_DAT`.

## 3. Logic điều kiện tiên quyết

Một điều kiện được coi là **đạt** khi:

1. Có kết quả học tập môn tiên quyết với `trang_thai = 'DAT'` **và**
   `diem_so >= diem_toi_thieu`; **hoặc**
2. `loai = 'SONG_HANH'` và sinh viên đang có đăng ký (`PENDING`/`CONFIRMED`)
   môn tiên quyết trong đúng `hoc_ky` + `nam_hoc` của môn đang xét.

Điểm được lấy bằng `MAX(diem_so)` trong các bản ghi `DAT`; `diem_cao_nhat` là
điểm cao nhất kể cả bản ghi `KHONG_DAT` để UI hiển thị.

Các hàm chính trong `services/prerequisiteService.js`:

| Hàm | Vai trò |
|---|---|
| `isRequirementMet` | Quyết định một điều kiện đạt/chưa đạt |
| `findUnmetPrerequisites` | Lọc điều kiện chưa đạt |
| `describeRequirement` | Trả chi tiết cho UI |
| `formatPrerequisiteError` | Tạo thông báo lỗi tiếng Việt |
| `checkPrerequisites` | Kiểm tra một môn |
| `checkPrerequisitesBatch` | Kiểm tra nhiều môn trong một lần nạp catalog + điểm |

### Cache tiên quyết

`services/prerequisiteCache.js` là read-model cache cho mùa đăng ký:

- `catalog` = toàn bộ `dieu_kien_tien_quyet` + tên môn, TTL
  `PREREQ_CATALOG_TTL_SEC` (mặc định 300 giây).
- `grades:<ma_sv>` = điểm đã đạt của một sinh viên, TTL
  `PREREQ_STUDENT_TTL_SEC` (mặc định 60 giây).
- L1 RAM trong process + L2 Redis (`prereq:v1:*`), single-flight khi cache miss.
- Bulkhead `PREREQ_CACHE_LOAD_CONCURRENCY` (mặc định 10) giới hạn query đồng
  thời khi cache lạnh.
- `saveGrade` gọi `invalidateStudent()` để điểm mới có hiệu lực ngay.
- Shared DB lỗi → phục vụ bản cache cũ trong
  `PREREQ_CACHE_STALE_IF_ERROR_SEC`; hết hạn mới fail-closed.
- `GET /health` trả `prerequisiteCache` (hit/miss/load, TTL, số entry).

## 4. Dữ liệu

Shared DB:

- `dieu_kien_tien_quyet(ma_mon, ma_mon_tien_quyet, loai, diem_toi_thieu, ghi_chu)`
- `ket_qua_hoc_tap(ma_sv, ma_mon, ma_lop, hoc_ky, nam_hoc, diem_so, diem_chu, trang_thai, nguon_du_lieu, synced_at)`
- `danh_muc_mon_hoc`, `sinh_vien`

Node DB: `dang_ky_hoc_phan`, `lop_hoc_phan`, `mon_hoc` (để xác định sinh viên
đã xác nhận lớp nào).

Dữ liệu tiên quyết thật đang có **5 điều kiện**; kiểm tra bằng:

```powershell
npm run audit:prereq
```

## 5. Health

`GET /health` dò **song song** Shared DB + 3 Node DB, mỗi probe có hạn
`HEALTH_PROBE_TIMEOUT_MS` (mặc định 1500 ms). Trả `200` nếu tất cả `ok`, ngược
lại `503` với `status: "DEGRADED"`. DB treo trả `timeout` thay vì treo endpoint.

`GET /health/live` luôn trả nhanh `{ ok: true, service, uptime }`.

## 6. Cấu hình

```env
EVALUATE_SERVICE_PORT=3004
SHARED_DB_URL=postgresql://...
NODE_CNTT_URL=postgresql://...
NODE_KT_URL=postgresql://...
NODE_CK_URL=postgresql://...

REQUEST_TIMEOUT_MS=20000
HEALTH_PROBE_TIMEOUT_MS=1500
SHUTDOWN_TIMEOUT_MS=10000
HTTP_REQUEST_TIMEOUT_MS=25000
HTTP_HEADERS_TIMEOUT_MS=66000

# Cache tiên quyết (L1 RAM + L2 Redis). Redis không bắt buộc.
UPSTASH_REDIS_URL=rediss://...
PREREQ_CACHE_ENABLED=true
PREREQ_CATALOG_TTL_SEC=300
PREREQ_STUDENT_TTL_SEC=60
PREREQ_CACHE_STALE_IF_ERROR_SEC=300
PREREQ_CACHE_MAX_ENTRIES=20000
PREREQ_CACHE_LOAD_CONCURRENCY=10

PG_POOL_MAX=10
PG_CONNECT_TIMEOUT_MS=5000
PG_STATEMENT_TIMEOUT_MS=15000
PG_QUERY_TIMEOUT_MS=15000
```

## 7. Kiểm thử

Từ thư mục gốc:

```powershell
npm run test:evaluate    # 14 test: logic, batch, cache/invalidate, chấm điểm
npm run audit:prereq     # audit dữ liệu thật trên Neon (chỉ đọc)
```

`test:evaluate` chạy `node --test evaluate-service/tests` và không cần kết nối
DB thật (dùng mock pool).

## 8. Ghi chú vận hành

- Service không tự xác thực người dùng; Gateway chặn quyền `GIANG_VIEN` trước
  khi gọi.
- Khi một Node DB lỗi, các endpoint cần dữ liệu Node đó trả lỗi; Gateway sẽ
  fail-closed cho luồng đăng ký.
- Khi Shared DB lỗi/timeout, Evaluate dùng bản cache cũ trong tối đa
  `PREREQ_CACHE_STALE_IF_ERROR_SEC`; quá hạn đó mới thất bại → Gateway không
  cho đăng ký (thà từ chối còn hơn ghi sai). Redis lỗi chỉ mất L2.
- Mọi lỗi route async được middleware lỗi trả JSON, không làm sập process.
