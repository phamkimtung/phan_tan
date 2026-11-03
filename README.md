# Hệ Thống Đăng Ký Học Phần Phân Tán (Microservices)

Dự án phát triển hệ thống phân tán phục vụ đăng ký học phần với **NeonDB (PostgreSQL)**, **Node.js/Express** và **Apache Kafka**.

---

## 📁 Bố Cục Thư Mục Chuẩn Microservices (Monorepo)

```text
phan_tan/
├── services/                          # 🛠️ TOÀN BỘ CÁC MICROSERVICES
│   ├── auth-service/                  # Service 1: Xác thực, Người dùng & API Gateway (Port 3000)
│   │   ├── config/
│   │   │   └── db.js                  # Kết nối NeonDB Shared & các node
│   │   ├── controllers/
│   │   │   ├── authController.js      # Đăng nhập (bcrypt, session), Đăng xuất
│   │   │   └── userController.js      # Lấy profile sinh viên, danh sách accounts
│   │   ├── middlewares/
│   │   │   └── authMiddleware.js      # Kiểm tra session đăng nhập & quyền ADMIN
│   │   ├── routes/
│   │   │   ├── auth.js                # /api/login, /api/logout
│   │   │   └── users.js               # /api/me, /api/accounts, /api/khoa
│   │   ├── server.js                  # Gateway tiếp nhận request, proxy /api/registration
│   │   ├── package.json
│   │   └── .env
│   │
│   └── registration-service/          # Service 2: Nghiệp Vụ Đăng Ký Học Phần (Port 3001)
│       ├── config/
│       │   ├── db.js                  # Kết nối DB phân tán
│       │   └── kafka.js               # Bắn sự kiện lên Apache Kafka topic
│       ├── controllers/
│       │   └── registrationController.js # Transaction ACID (FOR UPDATE), kiểm tra trùng lịch
│       ├── middlewares/
│       │   └── authHeader.js          # Nhận diện sinh viên qua Gateway header
│       ├── routes/
│       │   └── registrationRoutes.js  # /api/registration/(periods|classes|register|cancel...)
│       ├── init-db.js                 # Script tạo bảng lop_hoc_phan, dang_ky_hoc_phan & data mẫu
│       ├── server.js                  # Express server độc lập tại Port 3001
│       ├── package.json
│       ├── README.md                  # Hướng dẫn chi tiết API service
│       └── .env
│
├── frontend/                          # 🎨 GIAO DIỆN WEB CLIENT (HTML/CSS/JS)
│   ├── css/
│   │   └── style.css                  # Giao diện responsive, hiện đại
│   ├── js/
│   │   ├── login.js                   # Xử lý đăng nhập
│   │   └── dashboard.js               # Bảng điều khiển, Đăng ký học phần & Thời khóa biểu
│   ├── login.html                     # Trang đăng nhập
│   └── dashboard.html                 # Trang quản lý & đăng ký tín chỉ
│
├── shared/                            # 📦 TÀI NGUYÊN DÙNG CHUNG
│   ├── certs/
│   │   └── ca.pem                     # Chứng chỉ SSL Aiven Kafka
│   └── scripts/
│       ├── seed.js                    # Khởi tạo dữ liệu mẫu hệ thống (khoa, môn học, tài khoản)
│       ├── kafka_client.py            # Python Kafka Producer client
│       ├── main.py                    # Demo FastAPI
│       └── requirements.txt           # Thư viện Python
│
├── docs/                              # 📚 TÀI LIỆU
│   └── git-instructions.md            # Các lệnh git mẫu
│
├── backend/                           # 🔄 Thư mục forwarder tương thích ngược
├── .env                               # Biến môi trường hệ thống
├── .env.example                       # Mẫu cấu hình
├── .gitignore                         # Loại trừ file nhạy cảm & node_modules
├── package.json                       # Script điều phối khởi chạy toàn bộ hệ thống
└── README.md                          # Tài liệu tổng quan
```

---

## 🚀 Hướng Dẫn Khởi Chạy Nhanh Từ Thư Mục Gốc (`phan_tan/`)

### 1. Khởi tạo dữ liệu hệ thống (Chỉ cần chạy lần đầu)

Từ thư mục `phan_tan`:

```bash
# Seed dữ liệu gốc (khoa, sinh viên, tài khoản, danh mục môn học)
npm run seed

# Tạo bảng lớp học phần & dữ liệu mở lớp HK1 2026-2027
npm run init:reg-db
```

---

### 2. Khởi chạy các Microservices

Mở **2 cửa sổ Terminal** tại thư mục `phan_tan`:

* **Terminal 1: Khởi chạy Registration Microservice (Port 3001)**
  ```bash
  npm run start:reg
  ```
  *(Service sẵn sàng tại `http://localhost:3001`, kiểm tra health check tại `http://localhost:3001/health`)*

* **Terminal 2: Khởi chạy Auth Service & API Gateway (Port 3000)**
  ```bash
  npm run start:auth
  ```
  *(Truy cập ứng dụng web tại: **`http://localhost:3000`**)*

---

## 🔑 Tài Khoản Thử Nghiệm

Mật khẩu mặc định cho tất cả tài khoản: **`123456`**

| Tên đăng nhập | Vai trò | Khoa | Ghi chú |
| :--- | :--- | :--- | :--- |
| **`sv001`** | `SINH_VIEN` | CNTT | Thử đăng ký môn, hủy môn, xem lịch học |
| **`sv002`** | `SINH_VIEN` | KT | Sinh viên khoa Kinh tế |
| **`sv003`** | `SINH_VIEN` | CK | Sinh viên khoa Cơ khí |
| **`admin`** | `ADMIN` | Hệ thống | Xem danh sách toàn bộ tài khoản |
