# Hệ Thống Đăng Ký Học Phần Phân Tán (Microservices Architecture)

Hệ thống phân tán phục vụ đăng ký tín chỉ và quản lý học phần, được thiết kế theo kiến trúc **Microservices & Database per Service / Sharding theo Khoa** với **NeonDB (PostgreSQL)**, **Node.js/Express**, và **Apache Kafka (Aiven Cloud)**.

---

## 📁 Cấu Trúc Thư Mục Thực Tế

```text
pha_tan/
├── auth-service/                      # Service 1: Xác Thực & API Gateway / Aggregator (Port 3000)
│   ├── config/
│   │   ├── db.js                      # Kết nối NeonDB Shared & các node
│   │   └── kafka_client.py            # Python client phụ trợ Kafka
│   ├── controllers/
│   │   ├── authController.js          # Xử lý đăng nhập (bcrypt, session), đăng xuất
│   │   └── userController.js          # Thông tin cá nhân, danh sách tài khoản, danh sách khoa
│   ├── middlewares/
│   │   └── authMiddleware.js          # Kiểm tra phiên đăng nhập session & quyền ADMIN
│   ├── routes/
│   │   ├── auth.js                    # Endpoints /api/login, /api/logout
│   │   └── users.js                   # Endpoints /api/me, /api/accounts, /api/khoa
│   ├── server.js                      # Gateway, serve Frontend static, Aggregator điều hướng 3 Node
│   └── package.json                   # Dependencies riêng của auth-service
│
├── registration-service/              # Service 2: Microservice Đăng Ký Học Phần Theo Node (3001, 3002, 3003)
│   ├── config/
│   │   ├── db.js                      # Kết nối cơ sở dữ liệu riêng của Node (CNTT, KT, CK)
│   │   └── kafka.js                   # Kafka client (SSL/SASL) cho Outbox Publisher
│   ├── controllers/
│   │   └── registrationController.js  # Transaction ACID (FOR UPDATE), ghi outbox event
│   ├── middlewares/
│   │   └── authHeader.js              # Nhận diện ngữ cảnh sinh viên từ Gateway header
│   ├── routes/
│   │   └── registrationRoutes.js      # /api/registration/(classes, register, cancel, my-classes...)
│   ├── services/
│   │   └── outboxPublisher.js         # Quét outbox_event và publish lên Kafka
│   ├── init-db.js                     # Script nạp dữ liệu mẫu theo NODE_NAME (CNTT, KT, CK)
│   ├── server.js                      # Express server chạy đa thực thể theo NODE_NAME & PORT
│   └── package.json                   # Dependencies riêng của registration-service
│
├── sync-service/                      # Service 3: Kafka Consumer đồng bộ Shared DB (port 3005)
│   ├── config/
│   │   ├── db.js                      # Kết nối Shared DB
│   │   └── kafka.js                   # Consumer Kafka (SSL/SASL)
│   ├── services/
│   │   ├── registrationProjection.js  # Idempotent upsert read-model + dedupe event
│   │   └── syncConsumer.js            # Đọc topic node-*-events, commit offset sau DB commit
│   ├── migrations/001_shared_sync.sql # DDL read-model dang_ky_hoc_phan + processed_event
│   ├── migrate.js                     # Chạy migration Shared DB
│   ├── create-topics.js               # Tạo topic Kafka
│   └── server.js                      # Health endpoint + khởi động consumer
│
├── frontend/                          # Giao Diện Web SPA Client
│   ├── css/
│   │   └── style.css                  # CSS giao diện responsive, hiện đại
│   ├── js/
│   │   ├── login.js                   # Xử lý gửi request đăng nhập & lưu phiên
│   │   └── dashboard.js               # Đăng ký môn, hủy môn, xem TKB & thời gian thực
│   ├── login.html                     # Trang đăng nhập tài khoản
│   └── dashboard.html                 # Trang tổng quan & đăng ký tín chỉ sinh viên
│
├── backend/                           # Thư mục tương thích ngược
│   └── server.js                      # Forwarder gọi sang auth-service/server.js
│
├── dang-ky-hoc-phan-backend/          # Thư mục lưu trữ phiên bản backend cũ (monolithic)
│   └── ca.pem                         # Chứng chỉ SSL kết nối Aiven Kafka
│
├── db.txt                             # DDL SQL Schema hoàn chỉnh cho Shared DB và 3 Node Khoa
├── seed.js                            # Script nạp dữ liệu gốc vào Shared DB (khoa, tài khoản, môn học)
├── kafka_client.py                    # Script Python demo producer gửi message lên Apache Kafka
├── .env                               # File cấu hình biến môi trường DUY NHẤT (không commit git)
├── .env.example                       # Mẫu cấu hình môi trường chuẩn
├── .gitignore                         # Danh sách file và thư mục loại trừ khi push git
├── package.json                       # Scripts điều phối khởi chạy toàn bộ cụm phân tán
├── package-lock.json                  # Lock file dependencies ở thư mục gốc
└── README.md                          # Tài liệu hướng dẫn chi tiết dự án
```

---

## 🏗️ Kiến Trúc Hệ Thống Phân Tán

Hệ thống phân chia dữ liệu theo 2 cấp độ:
1. **Shared Database (NeonDB Central)**: Lưu trữ metadata hệ thống, danh mục khoa, danh mục môn học toàn trường, sinh viên, tài khoản, đợt đăng ký và log giao dịch toàn cục.
2. **Node Databases (NeonDB Sharding theo Khoa)**: Mỗi khoa có một cơ sở dữ liệu riêng biệt:
   - **Node CNTT** (Khoa Công nghệ thông tin)
   - **Node KT** (Khoa Kinh tế)
   - **Node CK** (Khoa Cơ khí)
   Chứa thông tin giảng viên trực thuộc khoa, lớp học phần mở, lịch học phòng học, kết quả đăng ký và Outbox Event.

```
                   ┌──────────────────────────────────────────────┐
                   │          Web Browser / Client                │
                   └──────────────────────┬───────────────────────┘
                                          │ HTTP (Port 3000)
                                          ▼
                   ┌──────────────────────────────────────────────┐
                   │       Auth Service & API Gateway             │
                   │    (Aggregator, Session, Proxy, Static)      │
                   └──────────────┬────────────────┬──────────────┘
                                  │                │
            ┌─────────────────────┘                └────────────────────┐
            ▼                                                           ▼
┌───────────────────────┐                               ┌───────────────────────────────┐
│   Shared Database     │                               │      Registration Cluster     │
│   (NeonDB PostgreSQL) │                               │  (3 Microservices phân tán)   │
│                       │                               │                               │
│ - khoa                │                               │ ┌───────────────────────────┐ │
│ - sinh_vien           │                               │ │ Node CNTT (Port 3001)     │ │
│ - tai_khoan           │                               │ ├───────────────────────────┤ │
│ - dot_dang_ky         │                               │ │ Node KT   (Port 3002)     │ │
│ - danh_muc_mon_hoc    │                               │ ├───────────────────────────┤ │
│ - giao_dich_dang_ky   │                               │ │ Node CK   (Port 3003)     │ │
└───────────────────────┘                               │ └─────────────┬─────────────┘ │
                                                        └───────────────┼───────────────┘
                                                                        │ Outbox Pattern
                                                                        ▼
                                                        ┌───────────────────────────────┐
                                                        │         Apache Kafka          │
                                                        │     (Aiven Cloud Cluster)     │
                                                        │ - node-cntt-events            │
                                                        │ - node-kt-events              │
                                                        │ - node-ck-events              │
                                                        └───────────────────────────────┘
```

**Đồng bộ Shared DB (Eventual Consistency):** Node Khoa ghi outbox trong cùng transaction nghiệp vụ. Outbox Publisher đẩy event lên Kafka; **Sync Service** (port 3005) tiêu thụ event, dedupe bằng `processed_event` và upsert read-model `dang_ky_hoc_phan` trên Shared DB. Gateway trả kết quả ngay, không chờ Shared DB. Chi tiết xem [`KAFKA_SYNC.md`](KAFKA_SYNC.md).

---

## ⚙️ Yêu Cầu Môi Trường

- **Node.js**: Phiên bản `>= 18.x` (khuyến nghị 20.x trở lên)
- **npm**: Đi kèm với Node.js
- **NeonDB**: 4 Database PostgreSQL (1 Shared DB + 3 Node DB: CNTT, KT, CK)
- **Python 3.x** *(tùy chọn)*: Nếu cần sử dụng module phát sự kiện `kafka_client.py`

---

## 🔧 Hướng Dẫn Cấu Hình `.env`

Dự án sử dụng **1 file `.env` duy nhất** đặt tại thư mục gốc `pha_tan/.env`.

Tạo file `.env` từ file mẫu:
```bash
cp .env.example .env
```

Nội dung cấu hình chuẩn:

```env
# ========================================================
# CẤU HÌNH NEON DB (PostgreSQL Connection String)
# ========================================================
SHARED_DB_URL=postgresql://neondb_owner:<password>@<shared-host>/neondb?sslmode=require
NODE_CNTT_URL=postgresql://neondb_owner:<password>@<cntt-host>/neondb?sslmode=require
NODE_KT_URL=postgresql://neondb_owner:<password>@<kt-host>/neondb?sslmode=require
NODE_CK_URL=postgresql://neondb_owner:<password>@<ck-host>/neondb?sslmode=require

# ========================================================
# CẤU HÌNH APACHE KAFKA (Aiven Cloud)
# ========================================================
KAFKA_BOOTSTRAP_SERVERS=xxxx.aivencloud.com:14512
KAFKA_USER=avnadmin
KAFKA_PASSWORD=your_kafka_password

# ========================================================
# CẤU HÌNH CỔNG VÀ ĐỊA CHỈ NỘI BỘ CHO CÁC SERVICE
# ========================================================
AUTH_SERVICE_PORT=3000
NODE_CNTT_URL_INTERNAL=http://localhost:3001
NODE_KT_URL_INTERNAL=http://localhost:3002
NODE_CK_URL_INTERNAL=http://localhost:3003
SESSION_SECRET=phan_tan_default_session_secret_2026
```

---

## 🗄️ Khởi Tạo Cơ Sở Dữ Liệu

### Bước 1: Tạo Schema DDL
Mở tệp [`db.txt`](file:///c:/Users/ACER/OneDrive/Máy tính/pha_tan/db.txt):
- Copy phần **`SHARED DB SCHEMA`** và thực thi trên Database **Shared DB**.
- Copy phần **`NODE KHOA SCHEMA (CNTT)`** và thực thi trên Database **Node CNTT**.
- Copy phần **`NODE KHOA SCHEMA (KT)`** và thực thi trên Database **Node KT**.
- Copy phần **`NODE KHOA SCHEMA (CK)`** và thực thi trên Database **Node CK**.

### Bước 2: Seed dữ liệu ban đầu
Từ thư mục gốc `pha_tan`:

```bash
# 1. Nạp dữ liệu vào Shared DB (Khoa, Môn học, Đợt đăng ký, Tài khoản)
npm run seed

# 2. Nạp dữ liệu mở lớp học phần & lịch học cho cả 3 node (CNTT, KT, CK)
npm run init:reg-db
```

---

## 🚀 Hướng Dẫn Cài Đặt & Chạy Ứng Dụng

### Bước 1: Cài đặt dependencies

Cài đặt các gói tại thư mục gốc và các service:
```bash
# Cài đặt công cụ điều phối (concurrently, cross-env) tại root
npm install

# Cài đặt dependencies cho Auth Service
cd auth-service && npm install && cd ..

# Cài đặt dependencies cho Registration Service
cd registration-service && npm install && cd ..
```

---

### Bước 2: Khởi chạy hệ thống

Có hai cách để khởi chạy:

#### Cách 1: Khởi chạy toàn bộ hệ thống bằng 1 lệnh duy nhất (Khuyến nghị)
```bash
npm start
```
*Lệnh này sẽ tự động khởi chạy cùng lúc cả 4 tiến trình:*
- **Auth Service / Gateway**: Port `3000`
- **Node CNTT Service**: Port `3001`
- **Node KT Service**: Port `3002`
- **Node CK Service**: Port `3003`

> `concurrently` được cấu hình tự khởi động lại process khi một service thoát
> bất thường (`--restart-tries -1 --restart-after 1000`). Nhờ vậy một lỗi code
> không bắt được chỉ làm service đó khởi động lại, không kéo sập cả hệ thống.

#### Cách 2: Chạy từng service trong các cửa sổ Terminal riêng biệt

* **Terminal 1: Khởi chạy 3 Node Registration**
  ```bash
  npm run start:reg
  ```
  *(Hoặc chạy độc lập từng node: `npm run start:cntt`, `npm run start:kt`, `npm run start:ck`)*

* **Terminal 2: Khởi chạy Auth Service & API Gateway**
  ```bash
  npm run start:auth
  ```

---

### Bước 3: Truy cập hệ thống

Mở trình duyệt web và truy cập địa chỉ:
👉 **`http://localhost:3000`**

---

## 🔑 Danh Sách Tài Khoản Thử Nghiệm

Mật khẩu mặc định cho tất cả các tài khoản: **`123456`**

| Tên đăng nhập | Vai trò | Khoa trực thuộc | Quyền hạn & Chức năng thử nghiệm |
| :--- | :--- | :--- | :--- |
| **`sv001`** | `SINH_VIEN` | CNTT | Đăng ký/hủy môn học khoa CNTT, xem thời khóa biểu, kiểm tra trùng lịch |
| **`sv002`** | `SINH_VIEN` | KT | Đăng ký/hủy môn học khoa Kinh tế |
| **`sv003`** | `SINH_VIEN` | CK | Đăng ký/hủy môn học khoa Cơ khí |
| **`admin`** | `ADMIN` | Hệ thống | Xem danh sách người dùng toàn hệ thống, kiểm tra node health |

---

## 📋 Danh Sách npm Scripts Trong `package.json`

| Lệnh | Chức năng |
| :--- | :--- |
| `npm start` | Chạy đồng thời Auth Service (3000), Evaluate (3004), Sync Service (3005) và toàn bộ 3 Node (3001, 3002, 3003) |
| `npm run start:auth` | Khởi chạy Auth Service & Gateway tại port 3000 |
| `npm run start:evaluate` | Khởi chạy Evaluate Service tại port 3004 |
| `npm run start:sync` | Khởi chạy Sync Service (Kafka consumer) tại port 3005 |
| `npm run start:reg` | Khởi chạy cùng lúc 3 Node phân tán (CNTT, KT, CK) qua concurrently |
| `npm run start:cntt` | Khởi chạy node CNTT (Port 3001) |
| `npm run start:kt` | Khởi chạy node KT (Port 3002) |
| `npm run start:ck` | Khởi chạy node CK (Port 3003) |
| `npm run dev` | Chạy toàn bộ hệ thống dưới chế độ auto-reload (`--watch`) |
| `npm run seed` | Chạy `seed.js` để nạp dữ liệu nền tảng vào Shared DB |
| `npm run init:reg-db`| Chạy `registration-service/init-db.js` nạp dữ liệu mẫu cho cả 3 node |
| `npm run migrate:reg` | Áp dụng migration chống oversell + chống Lost Update/Deadlock cho cả 3 node |
| `npm run audit:slots` | Audit dữ liệu trùng/oversell/lệch sĩ số (chỉ đọc) |
| `npm run audit:concurrency` | Audit cột `version`, trigger và tính nhất quán sĩ số (chỉ đọc) |
| `npm run audit:prereq` | Audit điều kiện tiên quyết và kết quả học tập thật trên Neon (chỉ đọc) |
| `npm run verify:slot` | Kiểm chứng bộ đếm slot Redis bằng request đồng thời |
| `npm run verify:locks` | Kiểm chứng Lost Update bằng hai transaction đồng thời thật |
| `npm run verify:tab-lock` | Kiểm chứng khóa tài khoản khi mở 2 tab |
| `npm run test:auth` | Unit test timeout + circuit breaker của Gateway (không cần DB) |
| `npm run test:evaluate` | Unit test logic điều kiện tiên quyết, kiểm tra đơn và batch |
| `npm run test:runtime` | Unit test process guard, error middleware, bulkhead (không cần DB) |
| `npm run verify:failover` | Kiểm chứng chống treo khi một node sập/treo |
| `npm run verify:crash` | Kiểm chứng process thoát mã 1 khi có exception/rejection không bắt được |
| `npm run test:reg` | Unit test cơ chế retry deadlock (không cần DB) |

> Chi tiết thiết kế và cách kiểm chứng: xem [`CHONG_OVERSALE.md`](./CHONG_OVERSALE.md),
> [`CHONG_LOST_UPDATE_DEADLOCK.md`](./CHONG_LOST_UPDATE_DEADLOCK.md),
> [`CHONG_NODE_SAP.md`](./CHONG_NODE_SAP.md),
> [`CHONG_CRASH_CASCADING.md`](./CHONG_CRASH_CASCADING.md) và
> [`MON_TIEN_QUYET.md`](./MON_TIEN_QUYET.md).

---

## 🌐 Danh Mục API Endpoints

### 1. Xác thực & Tài khoản (Auth Service - Port 3000)
- `POST /api/login`: Đăng nhập với `{ username, password }`
- `POST /api/logout`: Đăng xuất và xóa session
- `GET  /api/me`: Lấy thông tin tài khoản và sinh viên đang đăng nhập
- `GET  /api/accounts`: Danh sách tất cả tài khoản *(Yêu cầu ADMIN)*
- `GET  /api/khoa`: Danh sách các khoa đang hoạt động
- `GET  /api/health`: Kiểm tra trạng thái kết nối tới các DB, 3 Node và Evaluate Service (song song, có timeout)
- `GET  /api/health/live`: Liveness của riêng Gateway (không phụ thuộc Node/DB), dùng cho load balancer

### 2. Đăng Ký Học Phần (Gateway tổng hợp từ các Node)
- `GET  /api/registration/periods`: Danh sách đợt đăng ký tín chỉ từ Shared DB
- `GET  /api/registration/courses`: Danh mục môn học từ Shared DB
- `GET  /api/registration/classes`: Lấy danh sách lớp học phần đang mở (tổng hợp đồng thời từ 3 Node; Node lỗi bị bỏ qua và báo qua header `X-Degraded-Nodes`)
- `GET  /api/registration/prerequisites`: Trạng thái đủ/thiếu điều kiện tiên quyết của các môn đang mở (một query batch; kèm lý do chi tiết)
- `POST /api/registration/register`: Đăng ký lớp học phần (xử lý ACID transaction, khóa hàng FOR UPDATE, kiểm tra **tiên quyết**, trùng lịch và ghi nhận sự kiện). Thiếu điều kiện → `400 PREREQUISITE_NOT_MET`
- `POST /api/registration/cancel`: Hủy đăng ký lớp học phần và hoàn lại sĩ số
- `GET  /api/registration/my-classes`: Xem danh sách các lớp học phần sinh viên đã đăng ký thành công

### 3. Evaluate Service (Port 3004)
- `POST /api/evaluate/prerequisites/check`: Kiểm tra điều kiện tiên quyết cho **một** môn
  (`ma_sv`, `ma_mon`, `hoc_ky`, `nam_hoc`, `active_registrations`)
- `POST /api/evaluate/prerequisites/check-batch`: Kiểm tra **nhiều** môn bằng một query
  (`ma_sv`, `targets[]`, `active_registrations`) — dùng cho giao diện
- `GET  /api/evaluate/students`, `GET /api/evaluate/grades`, `POST /api/evaluate/grades`: Danh sách sinh viên/lớp và chấm điểm
