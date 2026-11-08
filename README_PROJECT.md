# XLink — Project Guide

Tài liệu giới thiệu cấu trúc và cách vận hành dự án đăng ký học phần phân tán. File này được tạo riêng, không thay thế `README.md`.

## 1. Dự án làm gì?

XLink là ứng dụng web cho phép sinh viên:

- Đăng nhập bằng tài khoản sinh viên.
- Xem lớp học phần đang mở, lọc danh sách theo khoa.
- Giữ chỗ một lớp học phần và xác nhận tất cả lớp đang giữ chỗ.
- Hủy lớp đã giữ hoặc đã xác nhận.
- Xem thời khóa biểu đã xác nhận; trang lịch học chỉ đọc.
- Tài khoản giảng viên chấm điểm cho sinh viên và hoàn thiện điều kiện tiên quyết.

Gateway áp giới hạn tổng cộng 18 tín chỉ cho các lớp đang giữ và đã xác nhận. Dữ liệu đăng ký được lưu tại database của node khoa và đồng bộ sang Shared DB.
Giảng viên có thể chấm điểm sinh viên đã xác nhận đăng ký; Evaluate Service lưu điểm trong Shared DB và kiểm tra điều kiện tiên quyết trước khi giữ chỗ hoặc xác nhận học phần.

## 2. Kiến trúc tổng quan

```text
Browser
  │ HTTP + session cookie
  ▼
auth-service (Gateway, port 3000)
  ├── phục vụ frontend/
  ├── xác thực tài khoản qua Shared DB
  ├── tổng hợp danh sách lớp
  ├── chuyển tiếp chức năng chấm điểm/điều kiện tiên quyết tới Evaluate Service
  └── điều phối nghiệp vụ tới node khoa
        ├── registration-service CNTT (port 3001) ── Node DB CNTT
        ├── registration-service KT   (port 3002) ── Node DB KT
        └── registration-service CK   (port 3003) ── Node DB CK

Evaluate Service (port 3004): chấm điểm và kiểm tra điều kiện tiên quyết

Shared DB (NeonDB): metadata, tài khoản, và bản đồng bộ đăng ký
Kafka (tùy chọn): sự kiện đăng ký, giữ chỗ, hủy
```

Trình duyệt gọi các API qua Gateway. Gateway gửi mã sinh viên tới node trong header `x-user-ma-sv`; không nên mở trực tiếp các node ra Internet.

## 3. Cấu trúc mã nguồn

| Thư mục/tệp | Trách nhiệm |
|---|---|
| `auth-service/server.js` | Express Gateway, phục vụ frontend, xác thực session, aggregator và API đăng ký |
| `evaluate-service/` | API chấm điểm sinh viên và kiểm tra điều kiện tiên quyết |
| `auth-service/config/db.js` | Pool kết nối Shared DB và các Node DB |
| `auth-service/controllers/` | Xử lý đăng nhập và dữ liệu tài khoản |
| `auth-service/routes/` | Các route xác thực và người dùng |
| `registration-service/server.js` | Khởi tạo một tiến trình node đăng ký theo `NODE_NAME` và `PORT` |
| `registration-service/controllers/registrationController.js` | Truy vấn lớp, giữ chỗ, xác nhận hàng loạt và hủy trong transaction |
| `registration-service/config/db.js` | Chọn Node DB theo `NODE_NAME` |
| `registration-service/config/kafka.js` | Kafka producer tùy chọn |
| `registration-service/routes/registrationRoutes.js` | API nội bộ của một node |
| `registration-service/init-db.js` | Nạp dữ liệu mẫu cho node được chọn |
| `frontend/` | HTML, CSS và JavaScript phía trình duyệt |
| `frontend/js/dashboard.js` | Logic trang tổng quan, đăng ký và lịch học |
| `frontend/registration.html` | Trang đăng ký và điều chỉnh học phần |
| `frontend/schedule.html` | Trang xem lịch học |
| `db.txt` | DDL cho Shared DB và Node DB |
| `seed.js` | Nạp dữ liệu mẫu vào Shared DB |
| `.env.example` | Mẫu biến môi trường; tạo `.env` cục bộ từ file này |
| `package.json` | Scripts điều phối các tiến trình |

## 4. Công nghệ và phụ thuộc

- Node.js 18+ và npm.
- Express cho HTTP API.
- PostgreSQL/NeonDB cho lưu trữ dữ liệu.
- `express-session` cho phiên đăng nhập.
- KafkaJS cho Kafka nếu đã cấu hình thông tin broker.
- Frontend viết bằng HTML/CSS/JavaScript thuần.

Kafka không bắt buộc để chạy các luồng đăng ký cốt lõi. Nếu chưa cấu hình biến Kafka, producer bỏ qua việc gửi event.

## 5. Cấu hình môi trường

Từ PowerShell tại thư mục gốc:

```powershell
Copy-Item .env.example .env
```

Điền các biến sau trong `.env`:

| Biến | Ý nghĩa |
|---|---|
| `SHARED_DB_URL` | PostgreSQL connection string cho Shared DB |
| `NODE_CNTT_URL` | PostgreSQL connection string cho Node DB CNTT |
| `NODE_KT_URL` | PostgreSQL connection string cho Node DB KT |
| `NODE_CK_URL` | PostgreSQL connection string cho Node DB CK |
| `AUTH_SERVICE_PORT` | Cổng Gateway; mặc định `3000` |
| `EVALUATE_SERVICE_PORT` | Cổng Evaluate Service; mặc định `3004` |
| `NODE_CNTT_URL_INTERNAL` | URL Gateway gọi node CNTT; mặc định `http://localhost:3001` |
| `NODE_KT_URL_INTERNAL` | URL Gateway gọi node KT; mặc định `http://localhost:3002` |
| `NODE_CK_URL_INTERNAL` | URL Gateway gọi node CK; mặc định `http://localhost:3003` |
| `EVALUATE_SERVICE_URL` | URL Gateway gọi Evaluate Service; mặc định `http://localhost:3004` |
| `SESSION_SECRET` | Khóa ký session; dùng chuỗi ngẫu nhiên và không chia sẻ công khai |
| `KAFKA_BOOTSTRAP_SERVERS` | Kafka broker; tùy chọn |
| `KAFKA_USER`, `KAFKA_PASSWORD` | Thông tin xác thực Kafka; tùy chọn |

Connection string và mật khẩu thật là bí mật. Không ghi chúng vào README, mã nguồn hoặc Git. Các npm scripts ở root tự gán `NODE_NAME`/`PORT` cho ba node, nên `NODE_*_PORT` trong `.env.example` không phải cấu hình được các scripts đó đọc.

## 6. Chuẩn bị database

1. Tạo một Shared DB và ba Node DB trên Neon.
2. Dùng `db.txt` để tạo Shared schema trên Shared DB, sau đó chạy schema node phù hợp trên từng Node DB.
3. Gateway đồng bộ đăng ký trong bảng Shared DB `dang_ky_hoc_phan`, dùng `ma_lhp` và unique constraint `(ma_sv, ma_lhp)`. Bảng đăng ký trong Node DB riêng biệt, dùng `ma_lop`.
4. Chạy dữ liệu mẫu từ thư mục gốc nếu đang thiết lập môi trường phát triển:

   ```powershell
   npm run seed
   npm run init:reg-db
   ```

Không chạy seed/init trên dữ liệu thật nếu chưa xác nhận ảnh hưởng và có kế hoạch sao lưu.

## 7. Cài đặt và khởi động

Tại thư mục gốc:

```powershell
npm install
npm install --prefix auth-service
npm install --prefix registration-service
npm install --prefix evaluate-service
npm start
```

Mở `http://localhost:3000`. Dừng các dịch vụ bằng `Ctrl+C`.

Nếu terminal đang ở thư mục cha chứa `phan_tan`, có thể chạy `npm start` ngay tại đó; lệnh sẽ chuyển tiếp tới scripts khởi động toàn hệ thống trong thư mục `phan_tan`.

Có thể chạy riêng theo các terminal:

```powershell
npm run start:reg
npm run start:evaluate
npm run start:auth
```

Các scripts trong `package.json`:

| Lệnh | Tác dụng |
|---|---|
| `npm start` | Chạy Gateway, Evaluate Service và ba node |
| `npm run start:auth` | Chạy Gateway |
| `npm run start:evaluate` | Chạy Evaluate Service |
| `npm run start:reg` | Chạy cả ba node |
| `npm run start:cntt` | Chạy node CNTT |
| `npm run start:kt` | Chạy node KT |
| `npm run start:ck` | Chạy node CK |
| `npm run dev` | Chạy toàn hệ thống với Node watch mode |
| `npm run seed` | Nạp dữ liệu mẫu Shared DB |
| `npm run init:reg-db` | Nạp dữ liệu mẫu cho cả ba Node DB |

## 8. Luồng đăng ký học phần

1. Giao diện tải danh sách lớp mở và lớp của sinh viên qua Gateway.
2. `POST /api/registration/register` gọi node sở hữu lớp. Node kiểm tra lớp và sĩ số, tạo đăng ký `PENDING` cùng việc giữ chỗ trong một transaction. Gateway đồng bộ trạng thái `PENDING` sang Shared DB.
3. `POST /api/registration/confirm-all` lấy tất cả lớp `PENDING`, xác nhận chúng trên các node liên quan và cập nhật trạng thái `CONFIRMED` ở Shared DB.
4. `POST /api/registration/cancel` chuyển đăng ký thành `CANCELLED`, hoàn lại chỗ ở node và đồng bộ Shared DB.
5. Hệ thống giới hạn tổng tín chỉ giữ chỗ/đã xác nhận ở mức 18. Lịch học chỉ hiển thị lớp `CONFIRMED` và không cung cấp thao tác sửa.
6. Tài khoản có vai trò `GIANG_VIEN` nhập/sửa điểm 0–10 (bước 0,1) cho sinh viên đã xác nhận lớp. Theo yêu cầu hiện tại, mọi tài khoản giảng viên có thể chấm/sửa điểm ở tất cả lớp. Điểm từ 4,0 được ghi trạng thái `DAT`; điểm thấp hơn ghi `KHONG_DAT`.
7. Khi đăng ký hoặc xác nhận, Gateway đối chiếu điểm `DAT` của môn tiên quyết với `diem_toi_thieu`. Môn `SONG_HANH` cũng được chấp nhận nếu sinh viên đang đăng ký môn đó trong cùng học kỳ và năm học.

Node ghi outbox event trong transaction đăng ký. Event có thể được gửi tới Kafka sau khi transaction hoàn tất.

## 9. API quan trọng

Các endpoint bên dưới được gọi qua `http://localhost:3000`. Endpoint nghiệp vụ yêu cầu đăng nhập, trừ khi nêu khác.

| Method | Endpoint | Mô tả |
|---|---|---|
| `POST` | `/api/login` | Đăng nhập `{ "username": "...", "password": "..." }` |
| `POST` | `/api/logout` | Hủy session |
| `GET` | `/api/me` | Tài khoản hiện tại |
| `GET` | `/api/accounts` | Danh sách tài khoản, chỉ ADMIN |
| `GET` | `/api/khoa` | Danh sách khoa |
| `GET` | `/api/health` | Kiểm tra DB và khả năng gọi các node |
| `GET` | `/api/registration/periods` | Các đợt đăng ký |
| `GET` | `/api/registration/courses` | Danh mục môn; hỗ trợ `?ma_khoa=CNTT` |
| `GET` | `/api/registration/classes` | Các lớp đang mở trên các node |
| `GET` | `/api/registration/my-classes` | Lớp đang giữ chỗ hoặc đã xác nhận |
| `POST` | `/api/registration/register` | Giữ chỗ lớp, body `{ "ma_lop": "..." }` |
| `POST` | `/api/registration/confirm-all` | Xác nhận tất cả lớp đang giữ chỗ |
| `POST` | `/api/registration/cancel` | Hủy lớp, body `{ "ma_lop": "..." }` |
| `GET` | `/api/grades` | Danh sách sinh viên đã xác nhận lớp, chỉ `GIANG_VIEN` |
| `GET` | `/api/grades/:ma_sv/prerequisite-courses` | Các lớp môn tiên quyết của sinh viên, chỉ `GIANG_VIEN` |
| `POST` | `/api/grades` | Lưu/sửa điểm, body `{ "ma_sv": "...", "ma_lop": "...", "diem_so": 8.5 }`, chỉ `GIANG_VIEN` |

Các node cũng expose `/health` và API đăng ký dưới `/api/registration`; Evaluate Service expose API nội bộ chấm điểm và kiểm tra tiên quyết. Gateway gọi các dịch vụ này và bảo vệ API chấm điểm bằng session cùng quyền `GIANG_VIEN`.

## 10. Dữ liệu demo và xử lý sự cố

`seed.js` tạo tài khoản demo `sv001`, `sv002`, `sv003`, `admin`, `gv001`; mật khẩu seed ban đầu là `123456`. Chỉ sử dụng tài khoản này ở môi trường phát triển.

- **Không đăng nhập được**: kiểm tra Shared DB, trạng thái tài khoản và thông tin đăng nhập.
- **Bị đưa về trang đăng nhập sau khi restart Gateway**: session đang được giữ trong bộ nhớ; đăng nhập lại.
- **Một khoa không tải lớp**: xem `GET /api/health`, kiểm tra tiến trình node, `NODE_NAME`, URL nội bộ và port.
- **Không đồng bộ NeonDB**: kiểm tra bảng Shared DB `dang_ky_hoc_phan`, tên cột `ma_lhp` và unique constraint `(ma_sv, ma_lhp)`.
- **Không có event Kafka**: kiểm tra cấu hình Kafka và log node; thiếu credentials thì gửi event được bỏ qua.
