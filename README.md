# Hệ Thống Đăng Ký Học Phần Phân Tán (Microservices)

Hệ thống phân tán phục vụ đăng ký học phần, xây dựng theo kiến trúc **Microservices** với **NeonDB (PostgreSQL phân tán)**, **Node.js/Express**, và **Apache Kafka**.

---

## 📁 Cấu Trúc Thư Mục

```text
pha_tan/
├── auth-service/                      # Service 1: Xác thực & API Gateway (Port 3000)
│   ├── config/
│   │   └── db.js                      # Kết nối NeonDB (shared + các node)
│   ├── controllers/
│   │   ├── authController.js          # Đăng nhập / Đăng xuất
│   │   └── userController.js          # Profile sinh viên, danh sách accounts
│   ├── middlewares/
│   │   └── authMiddleware.js          # Kiểm tra session & quyền ADMIN
│   ├── routes/
│   │   ├── auth.js                    # /api/login, /api/logout
│   │   └── users.js                   # /api/me, /api/accounts, /api/khoa
│   ├── server.js                      # Express server + reverse proxy → Port 3001
│   └── package.json
│
├── registration-service/              # Service 2: Đăng Ký Học Phần (Port 3001)
│   ├── config/
│   │   ├── db.js                      # Kết nối DB phân tán
│   │   └── kafka.js                   # Gửi sự kiện lên Apache Kafka
│   ├── controllers/
│   │   └── registrationController.js  # Transaction ACID, kiểm tra trùng lịch
│   ├── middlewares/
│   │   └── authHeader.js              # Nhận diện sinh viên qua Gateway header
│   ├── routes/
│   │   └── registrationRoutes.js      # /api/registration/*
│   ├── init-db.js                     # Tạo bảng & dữ liệu mẫu lớp học phần
│   ├── server.js                      # Express server độc lập
│   └── package.json
│
├── frontend/                          # Giao diện Web (HTML/CSS/JS)
│   ├── css/style.css
│   ├── js/
│   │   ├── login.js
│   │   └── dashboard.js
│   ├── login.html
│   └── dashboard.html
│
├── seed.js                            # Khởi tạo dữ liệu mẫu (khoa, sinh viên, tài khoản)
├── kafka_client.py                    # Python Kafka Producer
├── .env                               # ⚠️ File cấu hình DUY NHẤT (không push lên git)
├── .env.example                       # Mẫu cấu hình để tham khảo
├── .gitignore
├── package.json                       # Scripts điều phối chạy toàn bộ hệ thống
└── README.md
```

---

## ⚙️ Yêu Cầu

- **Node.js** >= 18
- **npm**
- **Python 3** (tuỳ chọn — chỉ cần nếu dùng Kafka Producer)
- Tài khoản **NeonDB** (PostgreSQL) đã tạo sẵn database
- Tài khoản **Aiven Kafka** (tuỳ chọn)

---

## 🔧 Cấu Hình

Toàn bộ hệ thống sử dụng **1 file `.env` duy nhất** ở thư mục gốc `pha_tan/.env`.

1. Copy file mẫu:
   ```bash
   cp .env.example .env
   ```

2. Điền thông tin thật vào `.env`:
   ```env
   # --- NeonDB ---
   SHARED_DB_URL=postgresql://...
   NODE_CNTT_URL=postgresql://...
   NODE_KT_URL=postgresql://...
   NODE_CK_URL=postgresql://...

   # --- Kafka (Aiven) ---
   KAFKA_BOOTSTRAP_SERVERS=xxx.aivencloud.com:14512
   KAFKA_USER=avnadmin
   KAFKA_PASSWORD=your_password

   # --- Services ---
   AUTH_SERVICE_PORT=3000
   REGISTRATION_SERVICE_PORT=3001
   REGISTRATION_SERVICE_URL=http://localhost:3001
   SESSION_SECRET=your_random_secret
   ```

> **Lưu ý:** File `.env` chứa credentials nhạy cảm, đã được thêm vào `.gitignore` và **KHÔNG** được push lên git.

---

## 🚀 Hướng Dẫn Khởi Chạy

### Bước 1 — Cài đặt dependencies

```bash
cd auth-service && npm install
cd ../registration-service && npm install
```

### Bước 2 — Khởi tạo dữ liệu (chỉ chạy lần đầu)

```bash
# Seed dữ liệu gốc (khoa, sinh viên, tài khoản, danh mục môn học)
npm run seed

# Tạo bảng lớp học phần & dữ liệu mở lớp HK1 2026-2027
npm run init:reg-db
```

### Bước 3 — Chạy hệ thống (mở 2 terminal)

**Terminal 1** — Registration Service (port 3001):
```bash
npm run start:reg
```

**Terminal 2** — Auth Service & API Gateway (port 3000):
```bash
npm run start:auth
```

### Bước 4 — Truy cập

Mở trình duyệt: **http://localhost:3000**

---

## 🔑 Tài Khoản Thử Nghiệm

Mật khẩu mặc định cho tất cả: **`123456`**

| Tên đăng nhập | Vai trò      | Khoa   | Ghi chú                              |
| :------------ | :----------- | :----- | :----------------------------------- |
| `sv001`       | `SINH_VIEN`  | CNTT   | Thử đăng ký môn, hủy môn, xem lịch  |
| `sv002`       | `SINH_VIEN`  | KT     | Sinh viên khoa Kinh tế               |
| `sv003`       | `SINH_VIEN`  | CK     | Sinh viên khoa Cơ khí                |
| `gv001`       | `GIANG_VIEN` | —      | Giảng viên                           |
| `admin`       | `ADMIN`      | —      | Xem danh sách toàn bộ tài khoản     |

---

## 🏗️ Kiến Trúc Hệ Thống

```
┌──────────┐       ┌──────────────────────┐       ┌────────────────────────┐
│ Frontend │──────▶│  Auth Service (3000)  │──────▶│ Registration Svc (3001)│
│  (HTML)  │       │  - Đăng nhập/xuất     │ proxy │  - Đăng ký học phần    │
└──────────┘       │  - Session quản lý    │       │  - Hủy đăng ký         │
                   │  - Reverse Proxy      │       │  - Kiểm tra trùng lịch │
                   └──────────┬───────────┘       └──────────┬─────────────┘
                              │                              │
                   ┌──────────▼───────────┐       ┌──────────▼─────────────┐
                   │   NeonDB (Shared)     │       │  NeonDB (Node CNTT,   │
                   │   - khoa, sinh_vien   │       │  KT, CK) — DB phân tán│
                   │   - tai_khoan         │       │  - lop_hoc_phan       │
                   │   - danh_muc_mon_hoc  │       │  - dang_ky_hoc_phan   │
                   └───────────────────────┘       └────────────────────────┘
                                                             │
                                                   ┌─────────▼──────────┐
                                                   │   Apache Kafka     │
                                                   │   (Aiven Cloud)    │
                                                   └────────────────────┘
```

---

## 📜 npm Scripts (chạy từ thư mục gốc)

| Lệnh                | Mô tả                                      |
| :------------------- | :------------------------------------------ |
| `npm run start:auth` | Chạy Auth Service & Gateway (port 3000)     |
| `npm run start:reg`  | Chạy Registration Service (port 3001)       |
| `npm run dev:auth`   | Chạy Auth Service ở chế độ dev (auto-reload)|
| `npm run dev:reg`    | Chạy Reg Service ở chế độ dev (auto-reload) |
| `npm run seed`       | Seed dữ liệu gốc vào Shared DB             |
| `npm run init:reg-db`| Tạo bảng & data mẫu cho Registration       |

---

## 📝 API Endpoints

### Auth Service (port 3000)

| Method | Endpoint         | Mô tả                  | Auth |
| :----- | :--------------- | :---------------------- | :--- |
| POST   | `/api/login`     | Đăng nhập               | ❌   |
| POST   | `/api/logout`    | Đăng xuất               | ✅   |
| GET    | `/api/me`        | Lấy thông tin user      | ✅   |
| GET    | `/api/accounts`  | Danh sách tài khoản     | ADMIN|
| GET    | `/api/khoa`      | Danh sách khoa          | ✅   |

### Registration Service (proxy qua port 3000)

| Method | Endpoint                          | Mô tả                     | Auth |
| :----- | :-------------------------------- | :------------------------- | :--- |
| GET    | `/api/registration/periods`       | Danh sách đợt đăng ký      | ✅   |
| GET    | `/api/registration/courses`       | Danh mục môn học           | ✅   |
| GET    | `/api/registration/classes`       | Danh sách lớp học phần     | ✅   |
| POST   | `/api/registration/register`      | Đăng ký lớp học phần       | ✅   |
| POST   | `/api/registration/cancel`        | Hủy đăng ký                | ✅   |
| GET    | `/api/registration/my-classes`    | Lớp đã đăng ký của SV      | ✅   |
