# Course Registration Microservice (Dịch vụ Đăng ký Học phần Phân tán)

Dịch vụ độc lập phụ trách nghiệp vụ **Đăng ký Học phần** trong hệ thống phân tán, tích hợp NeonDB (PostgreSQL) và Apache Kafka.

---

## 🏛️ Kiến trúc Microservices

```text
[ Browser / Client ]
         │
         │  (Gọi API hoặc qua Reverse Proxy)
         ▼
┌───────────────────────────────┐     Proxy (/api/registration)    ┌─────────────────────────────────┐
│     Auth & User Service       │ ───────────────────────────────► │  Course Registration Service    │
│   (Port 3000 - server.js)     │     (Kèm Header x-user-ma-sv)    │     (Port 3001 - server.js)     │
└──────────────┬────────────────┘                                  └────────────────┬────────────────┘
               │                                                                    │
               ▼                                                                    ▼
        [ Shared DB ]                                                     [ Shared & Node DBs ]
  (tai_khoan, sinh_vien...)                                           (lop_hoc_phan, dang_ky...)
                                                                                    │
                                                                                    ▼ Bắn Event
                                                                            [ Apache Kafka ]
                                                                       (node-cntt-events, etc.)
```

---

## 📋 Danh sách API Endpoints

Service chạy độc lập tại: **`http://localhost:3001`**

| Method | Endpoint | Mô tả | Yêu cầu Header / Body |
| :--- | :--- | :--- | :--- |
| **GET** | `/health` | Kiểm tra tình trạng hoạt động và kết nối DB | Không |
| **GET** | `/api/registration/periods` | Lấy danh sách các đợt đăng ký | Không |
| **GET** | `/api/registration/courses` | Lấy danh mục môn học mở | Query: `?ma_khoa=CNTT` *(tùy chọn)* |
| **GET** | `/api/registration/classes` | Danh sách lớp học phần (kèm sĩ số, lịch) | Query: `?ma_mon=...&ma_khoa=...` |
| **POST** | `/api/registration/register` | Đăng ký lớp học phần (kiểm tra trùng lịch, sĩ số) | Header `x-user-ma-sv` hoặc Body: `{ ma_lhp }` |
| **GET** | `/api/registration/my-classes` | Lịch học / Lớp đã đăng ký của sinh viên | Header `x-user-ma-sv` |
| **POST** | `/api/registration/cancel` | Hủy lớp học phần đã đăng ký | Header `x-user-ma-sv`, Body: `{ ma_lhp }` |

---

## ⚡ Các tính năng kỹ thuật nổi bật

1. **Khóa dòng dữ liệu (ACID Transaction with Row Locking)**:
   - Sử dụng `SELECT ... FOR UPDATE` khi đăng ký để tránh tình trạng **Race Condition** và **Overbooking** (vượt quá sĩ số lớp học phần khi có nhiều sinh viên bấm cùng lúc).
2. **Kiểm tra trùng lịch học tự động**:
   - So sánh thứ học (`thu`) và khoảng tiết học `[tiet_bat_dau, tiet_ket_thuc]` với tất cả các lớp sinh viên đã đăng ký trước đó.
3. **Event-Driven với Apache Kafka**:
   - Khi đăng ký hoặc hủy lớp học phần thành công, một sự kiện (`COURSE_REGISTERED`, `COURSE_CANCELLED`) được bắn vào topic Kafka tương ứng (ví dụ: `node-cntt-events`).
4. **Hỗ trợ API Gateway & CORS**:
   - Có thể gọi trực tiếp tới Port 3001 hoặc gọi thông qua Gateway ở Port 3000 (`/api/registration/*`).

---

## 🚀 Hướng dẫn khởi chạy

### Cách 1: Khởi tạo database & chạy độc lập (Microservice Mode)

1. **Khởi tạo dữ liệu mẫu và bảng lớp học phần**:
   ```bash
   cd registration-service
   node init-db.js
   ```

2. **Khởi chạy Registration Service**:
   ```bash
   node server.js
   ```
   *(Service sẽ lắng nghe tại cổng `http://localhost:3001`)*

3. **Khởi chạy Auth Service / Gateway (ở terminal khác)**:
   ```bash
   cd ../backend
   npm start
   ```
   *(Mở trình duyệt: `http://localhost:3000`)*
