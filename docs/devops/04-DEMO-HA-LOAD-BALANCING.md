# Demo Horizontal Scaling, Load Balancing & Zero-Downtime Failover (HA)

Kịch bản này chứng minh khả năng **mở rộng ngang (Horizontal Scaling)**, **cân bằng tải (Load Balancing)**,
**Stateless Session** và **High Availability (Zero-Downtime Failover)** của hệ thống phân tán `lucky-wizard`.

---

## 1. Kiến trúc triển khai (`docker-compose.ha.yml`)

```mermaid
flowchart LR
  Client["Browser / Locust / Test Script"] -->|"HTTP :3000"| LB["Nginx Load Balancer<br/>Round-Robin + Failover<br/>max_fails=1, fail_timeout=5s"]
  LB --> A1["auth-1<br/>X-Instance-Id: auth-1"]
  LB --> A2["auth-2<br/>X-Instance-Id: auth-2"]
  LB --> A3["auth-3<br/>X-Instance-Id: auth-3"]
  A1 & A2 & A3 --> Back["Evaluate + 3 Node Khoa (CNTT/KT/CK) + Sync"]
  Back --> Cloud["NeonDB + Upstash Redis + Aiven Kafka"]
```

- **Nginx LB** ([`docker/nginx-lb.conf`](../../docker/nginx-lb.conf)) chia tải luân phiên (Round-Robin) cho 3 replica `auth-1`, `auth-2`, `auth-3`.
- Mọi response từ `auth-service` đều gắn header **`X-Instance-Id`** và Nginx gắn thêm **`X-LB-Upstream`** để quan sát trực tiếp replica nào đang xử lý request.
- Vì hệ thống dùng **Stateless HMAC Token** (`Authorization: Bearer`, ký bằng chung `SESSION_SECRET`) thay vì lưu phiên trong RAM của 1 server, nên user đăng nhập ở `auth-1` vẫn gọi tiếp sang `auth-2`, `auth-3` bình thường mà không cần *sticky session*.

---

## 2. Chạy kịch bản test tự động (1 lệnh)

*(Đảm bảo Docker Desktop đang bật và cổng `3000` đang trống — nếu đang chạy `npm start` hay `docker compose up` thì tắt trước.)*

```powershell
# 1. Khởi động cụm HA (Nginx LB + 3 auth-service + 5 backend service)
npm run ha:up

# 2. Kiểm tra đủ 9 container đang chạy
npm run ha:ps

# 3. Chạy kịch bản test tự động 4 pha
npm run test:ha
```

### 4 pha mà `npm run test:ha` ([`scripts/test-ha-failover.js`](../../scripts/test-ha-failover.js)) tự động kiểm chứng:

1. **Phase 1 — Load Balancing:** bắn 30 request vào `/api/health/live` → chứng minh tải chia đều sang `auth-1`, `auth-2`, `auth-3`.
2. **Phase 2 — Stateless Session:** đăng nhập 1 lần (`sv001`), lấy Bearer token rồi gọi `/api/me` 18 lần → chứng minh cả 3 replica đều xác thực `200 OK` đồng nhất.
3. **Phase 3 — Live Failover (Zero-Downtime):** mở luồng request nền chạy liên tục, đồng thời chạy `docker stop lw-ha-auth-1` rồi `docker stop lw-ha-auth-2` → chứng minh:
   - Luồng nền **0 request lỗi** (Nginx tự chuyển sang replica khỏe qua `proxy_next_upstream`),
   - Sinh viên **không bị văng đăng nhập**,
   - Khi chỉ còn `auth-3`, toàn bộ 100% traffic tự dồn sang `auth-3`.
4. **Phase 4 — Auto-Recovery:** bật lại `lw-ha-auth-1` và `lw-ha-auth-2` → chứng minh cả 3 replica tự động quay lại pool nhận tải.

---

## 3. Demo trực quan bằng Locust + Trình duyệt (trước lớp)

1. Bật cụm HA (`npm run ha:up`).
2. Mở Locust chế độ `browse` (`npm run loadtest:ui`, mở `http://localhost:8089`, nhập **30 users**, **10 ramp up**, bấm **START**).
3. Chuyển sang tab **CHARTS** của Locust đang chạy đều `0% Failures`.
4. Ở terminal, tắt nóng 2 trên 3 Gateway:
   ```powershell
   docker stop lw-ha-auth-1 lw-ha-auth-2
   ```
   - Quan sát trên Locust: **Failures vẫn giữ 0%**, RPS vẫn chạy đều nhờ `auth-3` gánh tải.
   - Mở trình duyệt vào `http://localhost:3000` (F12 → tab **Network** → bấm 1 request `/api/...` → mục **Response Headers**): thấy `X-Instance-Id: auth-3`.
5. Bật lại 2 replica:
   ```powershell
   docker start lw-ha-auth-1 lw-ha-auth-2
   ```
   - Tải lại trang nhiều lần sẽ thấy `X-Instance-Id` xoay vòng trở lại `auth-1` → `auth-2` → `auth-3`.

---

## 4. Demo Auto-Scaling (1 replica bình thường → tự chia tải ra 3 replica khi quá tải)

Bộ điều khiển [`scripts/autoscaler.js`](../../scripts/autoscaler.js) theo dõi trực tiếp **CPU% (`docker stats`)**, **RPS 10s gần nhất** và **số request đang xử lý (`inflight`)** từ `/api/health/live` mỗi 2 giây:

- **Bình thường:** chỉ chạy duy nhất `auth-1`, tắt `auth-2` và `auth-3`; Nginx chỉ route về `auth-1`.
- **Scale-Out (1 → 3 replica):** khi `auth-1` vượt ngưỡng (`CPU >= 25%` hoặc `RPS >= 15/s` hoặc `inflight >= 8`) trong 2 nhịp liên tiếp → tự chạy `docker start lw-ha-auth-2 lw-ha-auth-3`, chờ 2 replica sẵn sàng, rồi cập nhật Nginx sang Round-Robin 3 server + `nginx -s reload` (**Zero-Downtime**).
- **Scale-In (3 → 1 replica):** khi tải giảm thấp liên tục `20s` → Nginx rút traffic về lại `auth-1` trước, chờ 2s cho request dở hoàn tất rồi mới tắt `auth-2` và `auth-3`.

### Các bước chạy demo Auto-Scaling trực quan

1. **Terminal 1 — dựng cụm HA (rebuild image mới có metric RPS/inflight):**
   ```powershell
   npm run ha:up
   ```
2. **Terminal 2 — bật bộ điều khiển Auto-Scaler:**
   ```powershell
   npm run ha:autoscale
   ```
   *(Autoscaler sẽ tự tắt `auth-2`, `auth-3` và in dòng trạng thái `replicas=1 | auth-1=...% | RPS=0.0 | BÌNH THƯỜNG` mỗi 2 giây.)*
3. **Terminal 3 — bật Locust Web UI:**
   ```powershell
   npm run loadtest:both
   ```
4. **Mở `http://localhost:8089`:**
   - Tick chọn **`LoginBurstStudent`** *(đánh vào `POST /api/auth/login` có `bcrypt` tốn CPU — thấy hiệu quả chia tải cực rõ)*, hoặc chọn `BrowseStudent` với 50+ users.
   - Nhập **Number of users**: `40`, **Ramp up**: `10`, bấm **START**.
5. **Quan sát 2 màn hình song song (Terminal 2 + tab CHARTS của Locust):**
   - **Giai đoạn 1 (10 giây đầu — 1 replica `auth-1`):** `auth-1` bị giới hạn `0.5 CPU`, CPU vọt lên ~40–50%, `p95` trên Locust tăng cao.
   - **Giai đoạn 2 (Scale-Out tự động):** Terminal 2 in `[SCALE-OUT]`, khởi động `auth-2`, `auth-3` và reload Nginx. Ngay sau đó trên biểu đồ Locust, **RPS tăng vọt và Response Time tụt giảm rõ rệt** trong khi **Failures = 0%**; terminal in cả 3 con chia tải đều `auth-1=...% auth-2=...% auth-3=...%`.
   - **Giai đoạn 3 (Scale-In tự động):** Bấm **STOP** trên Locust → chờ `20 giây`, Terminal 2 in `[SCALE-IN]`, rút traffic về `auth-1` và tắt `auth-2`, `auth-3`.

Khi demo xong, dọn stack HA bằng:

```powershell
npm run ha:down
```
