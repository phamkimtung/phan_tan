# Docker Test Environment — Hướng dẫn

Bộ test Docker cho phép chạy **toàn bộ hệ thống microservice** trên máy local
**không cần** cloud services (Neon, Upstash, Aiven). Hỗ trợ test tích hợp và
test sập node (fault tolerance).

## Kiến trúc test

```
┌──────────────────────────────────────────────────────────┐
│                   Docker Network: lw-test                 │
│                                                           │
│  ┌─────────┐  ┌──────────┐  ┌───────┐                   │
│  │PostgreSQL│  │  Redis   │  │ Kafka │  ◄── Infrastructure│
│  │ 4 DBs   │  │          │  │ KRaft │                    │
│  └────┬────┘  └────┬─────┘  └───┬───┘                    │
│       │            │            │                         │
│  ┌────┴────────────┴────────────┴──────────────────┐     │
│  │                                                  │     │
│  │  ┌─────────┐    ┌────────────┐                   │     │
│  │  │  Auth   │───▶│  Evaluate  │                   │     │
│  │  │ Gateway │    │  Service   │                   │     │
│  │  │ :3000   │    │   :3004    │                   │     │
│  │  └────┬────┘    └────────────┘                   │     │
│  │       │                                          │     │
│  │  ┌────┴─────┬──────────┬──────────┐              │     │
│  │  │          │          │          │              │     │
│  │  ▼          ▼          ▼          ▼              │     │
│  │ Node      Node       Node       Sync            │     │
│  │ CNTT      KT         CK        Service          │     │
│  │ :3001     :3002      :3003      :3005            │     │
│  │                                                  │     │
│  └──────────────────────────────────────────────────┘     │
└──────────────────────────────────────────────────────────┘
```

## Yêu cầu

- **Docker Desktop** (hoặc Docker Engine + Compose v2)
- Khoảng **2 GB RAM** trống cho containers

## Lệnh nhanh

### 1. Khởi động stack test

```powershell
docker compose -f docker-compose.test.yml up --build -d
```

Lần đầu build image mất ~2-3 phút. Sau đó chờ ~30 giây để tất cả services
sẵn sàng.

### 2. Kiểm tra stack

```powershell
# Xem status containers
docker compose -f docker-compose.test.yml ps

# Health check nhanh
curl.exe -s http://localhost:13000/api/health | python -m json.tool
```

### 3. Chạy test tích hợp

```powershell
powershell -File scripts/test-integration.ps1
```

Test bao gồm:
- Health check tất cả services
- Đăng nhập (sv001 / 123456)
- Xem danh sách lớp (tất cả + theo khoa)
- Đăng ký học phần
- Xem lớp đã đăng ký
- Kiểm tra frontend

### 4. Chạy test sập node

```powershell
powershell -File scripts/test-node-crash.ps1
```

Kịch bản test:

| # | Kịch bản | Kỳ vọng |
|---|---|---|
| 1 | Kill node KT | Gateway sống, partial data, cảnh báo |
| 2 | Xem lớp khi KT sập | Trả lớp CNTT + CK, bỏ KT |
| 3 | Đăng ký khi KT sập | 503 fail-closed (không đủ dữ liệu) |
| 4 | Restart node KT | Tự phục hồi, breaker đóng |
| 5 | Kill Evaluate | Xem lớp vẫn hoạt động |
| 6 | Kill tất cả node | 503 ALL_NODES_UNAVAILABLE |
| 7 | Restart tất cả | Hồi phục hoàn toàn |
| 8 | Rapid restart CNTT | Partial → hồi phục nhanh |

### 5. Test thủ công sập node

```powershell
# Kill một node bất kỳ
docker stop lw-test-node-kt

# Kiểm tra health
curl.exe -s http://localhost:13000/api/health | python -m json.tool

# Xem lớp (partial)
curl.exe -s http://localhost:13000/api/registration/classes

# Restart node
docker start lw-test-node-kt

# Kill rồi start nhanh
docker restart lw-test-node-cntt
```

### 6. Dọn dẹp

```powershell
# Dừng + xóa containers + volumes
docker compose -f docker-compose.test.yml down -v

# Chỉ dừng (giữ data)
docker compose -f docker-compose.test.yml down
```

## Tài khoản demo

| Username | Password | Vai trò |
|---|---|---|
| admin | 123456 | ADMIN |
| sv001 | 123456 | SINH_VIEN (CNTT) |
| sv002 | 123456 | SINH_VIEN (KT) |
| sv003 | 123456 | SINH_VIEN (CK) |
| gv001 | 123456 | GIANG_VIEN |

## Ports

| Service | Container | Host Port |
|---|---|---|
| Auth Gateway | lw-test-auth | 13000 |
| PostgreSQL | lw-test-pg | 15432 |
| Redis | lw-test-redis | 16379 |
| Kafka | lw-test-kafka | 9094 |

> Các service nội bộ (evaluate:3004, node-*:3001-3003, sync:3005) chỉ
> truy cập được từ trong Docker network, không expose ra host.

## Khác biệt so với production

| | Production (.env) | Test (docker-compose.test.yml) |
|---|---|---|
| PostgreSQL | Neon (cloud) | Local container |
| Redis | Upstash (cloud, TLS) | Local container (no TLS) |
| Kafka | Aiven (SASL+SSL) | Local KRaft (plaintext) |
| SSL | rejectUnauthorized: false | Không SSL |
| Data | Persistent | Xóa khi `down -v` |
