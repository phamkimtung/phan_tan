# Evaluate Service

Dịch vụ chấm điểm và kiểm tra điều kiện tiên quyết cho XLink. API được API Gateway gọi nội bộ; quyền người dùng được xác thực tại Gateway.

## API nội bộ

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/health` | Trạng thái Shared DB và ba Node DB |
| `GET` | `/api/evaluate/students` | Danh sách sinh viên đã xác nhận đăng ký |
| `GET` | `/api/evaluate/students/:ma_sv/prerequisite-courses` | Các lớp môn tiên quyết sinh viên có thể được chấm |
| `GET` | `/api/evaluate/grades` | Danh sách đăng ký lớp và điểm hiện có |
| `POST` | `/api/evaluate/grades` | Lưu/sửa điểm `{ "ma_sv": "SV001", "ma_lop": "LHP1", "diem_so": 8.5 }` |
| `POST` | `/api/evaluate/prerequisites/check` | Kiểm tra điểm tiên quyết của sinh viên trước khi đăng ký |

Điểm hợp lệ từ 0 đến 10, tối đa một chữ số thập phân. Điểm từ 4,0 được lưu với trạng thái `DAT`; điểm thấp hơn được lưu là `KHONG_DAT`. Mọi tài khoản `GIANG_VIEN` được phép chấm điểm tất cả lớp.
Danh sách môn có thể chấm chỉ gồm lớp mà sinh viên đã xác nhận đăng ký và môn học được khai báo là môn tiên quyết trong `dieu_kien_tien_quyet`.

## Cấu hình và chạy

Service đọc `.env` tại thư mục này (hoặc `.env` ở thư mục gốc), dùng `SHARED_DB_URL` và `NODE_CNTT_URL`, `NODE_KT_URL`, `NODE_CK_URL`.

```powershell
npm start
```

Cổng mặc định là `3004`, có thể đổi bằng `EVALUATE_SERVICE_PORT`. Chạy kiểm thử đơn vị:

```powershell
npm test
```

Schema Shared DB cần có `ket_qua_hoc_tap`, `dieu_kien_tien_quyet` và `danh_muc_mon_hoc`; xem `../db.txt`.
