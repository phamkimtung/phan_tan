# Deploy nhanh để test trên Internet (Cloudflare Quick Tunnel)

Mục tiêu: đưa web ra Internet có HTTPS trong vài phút, **không cần VPS/domain**.
Phù hợp để test nội bộ; không dùng cho production.

> **Triển khai chính thức bằng CI/CD lên Azure VM (GitHub Actions + GHCR + Docker Compose):**
> xem [`docs/devops/00-TONG-KET-DEVOPS.md`](./docs/devops/00-TONG-KET-DEVOPS.md) và
> [`docs/devops/02-HUONG-DAN-TRIEN-KHAI.md`](./docs/devops/02-HUONG-DAN-TRIEN-KHAI.md).

## Kiến trúc khi chạy tunnel

```
Internet ──HTTPS──> Cloudflare Edge ──tunnel──> localhost:3000 (auth-service)
                                                   ├─ frontend/ (static)
                                                   ├─ /api/*  (Gateway)
                                                   ├─> localhost:3001-3003 (3 Node khoa)
                                                   ├─> localhost:3004 (Evaluate)
                                                   └─> localhost:3005 (Sync, Kafka consumer)
```

Chỉ **port 3000** ra Internet. Các port 3001-3005 vẫn chỉ nghe trên máy.
Neon / Upstash / Aiven Kafka là dịch vụ cloud, không cần mở port.

## 1. Chuẩn bị (một lần)

```powershell
# Node 20+ và đã cài dependencies
npm install

# Cloudflare Tunnel
winget install --id Cloudflare.cloudflared -e --source winget
```

`.env` phải có đủ `SHARED_DB_URL`, `NODE_*_URL`, `UPSTASH_REDIS_URL`,
`SESSION_SECRET`, cấu hình Kafka. Không commit `.env`.

## 2. Chạy stack

Cách 1 — chạy trực tiếp bằng Node:

```powershell
npm start
```

Cách 2 — chạy bằng Docker (khuyến nghị khi đã có Docker):

```powershell
docker compose up -d --build
docker compose ps          # 6 container phải healthy
```

Kiểm tra nội bộ trước khi mở ra ngoài:

```powershell
curl.exe -s http://localhost:3000/api/health
# shared=ok, nodes ok, evaluateService=ok, redis.ready=true, degraded=false
```

Nếu muốn dùng stack test tự chứa (Postgres/Redis/Kafka local, Gateway ở
**13000**), xem [DOCKER_TEST.md](DOCKER_TEST.md), rồi mở tunnel tới cổng 13000:

```powershell
npx cloudflared tunnel --url http://localhost:13000 --no-autoupdate
```

## 3. Mở tunnel

Cách 1 — Cloudflare Quick Tunnel:

```powershell
npm run tunnel
```

Output có dạng:

```
https://<ten-ngau-nhien>.trycloudflare.com
```

Cách 2 — Serveo (dự phòng khi Cloudflare trả `429 Tunnelstore request failed`):

```powershell
npm run tunnel:serveo
```

Output có dạng:

```
https://<id>.serveousercontent.com
```

Mở URL đó từ điện thoại/máy khác để test thật.

## 4. Demo 2 người tranh 1 slot trên dữ liệu thật

Demo chạy trực tiếp trên **stack chính** (`docker-compose.yml`, Neon/Upstash/Aiven,
Gateway `3000`), không dùng `docker-compose.test.yml`. Stack test
(`docker-compose.test.yml`, cổng 13000) chỉ dành cho test sập node/phân tán;
demo này không dùng nó.

Dùng lớp thật có sẵn **`TEST01_L01`** (môn `TEST01` — "Môn Test Giới Hạn Slot",
khoa CNTT), sức chứa đúng **1 sinh viên**.

Trước mỗi lần demo, trả lớp về trạng thái 1 slot bằng API thật:

```powershell
npm run demo:reset
```

Script đăng nhập `sv001`/`sv003`, gọi `POST /api/registration/cancel` cho đúng
lớp này, xóa cache/slot Redis và kiểm tra lại slot. Không xóa lớp, không đụng
đăng ký của sinh viên khác. Tài khoản nào không có đăng ký hiệu lực sẽ nhận
`404` và được bỏ qua.

Thông tin demo:

| Mục | Giá trị |
|---|---|
| URL | URL tunnel đang chạy |
| Lớp | `TEST01_L01` — "Môn Test Giới Hạn Slot" (CNTT) |
| Sức chứa | 1 |
| Tài khoản | `sv001 / 123456` và `sv003 / 123456` |
| Kỳ vọng | 1 tài khoản nhận `200` (giữ slot), tài khoản còn lại nhận `409 CLASS_FULL` |

> Cần lớp synthetic riêng? `npm run demo:reset:synthetic` tạo/reset
> `LHP_DEMO_01` trên Node KT. Mặc định **không** dùng lớp này.

Cách trình diễn:

1. Mở 2 cửa sổ ẩn danh (hoặc 2 máy/2 trình duyệt khác nhau).
2. Đăng nhập `sv001` ở cửa sổ 1, `sv003` ở cửa sổ 2.
3. Cả hai vào danh sách lớp, tìm `TEST01_L01` (còn 1 slot).
4. Đếm 3-2-1 rồi cả hai cùng bấm **Đăng ký**.
5. Một người thành công, người còn lại thấy "Lớp đã hết chỗ" (`CLASS_FULL`).
6. Chạy lại `npm run demo:reset` trước lần demo tiếp theo.

> Nếu dùng chung một trình duyệt, phiên đăng nhập có thể ghi đè nhau. Luôn dùng
> 2 phiên tách biệt (2 cửa sổ ẩn danh riêng hoặc 2 thiết bị).

## 5. Load test nhiều người đăng nhập / tranh slot (Locust)

Dùng **Locust** chạy trên stack thật ở `http://localhost:3000` (không qua
tunnel). Chi tiết đầy đủ ở [`loadtest/README.md`](loadtest/README.md).

```powershell
pip install --user locust          # một lần
npm run loadtest:seed              # 50 tài khoản lt0001..lt0050
npm run loadtest:reset             # trả TEST01_L01 về 1 slot
```

**Kịch bản browse** (nhiều người đăng nhập + tải dữ liệu):

```powershell
npm run loadtest:ui
```

Mở <http://localhost:8089>, chọn 20–100 users, spawn rate 5–20. Locust đăng
nhập từng VU rồi gọi `classes`, `my-classes`, `prerequisites`, `courses`, `/me`.

**Kịch bản race** (50 người tranh 1 slot):

```powershell
npm run loadtest:race
```

Hoặc xem trên UI:

```powershell
$env:LOADTEST_MODE="race"
$env:LOADTEST_RACE_WARMUP="15"
npm run loadtest:ui
```

Chọn 50 users, spawn rate 10. Kỳ vọng cuối phiên:

| Kết quả | Số lượng | Ý nghĩa |
|---|---:|---|
| `200` | 1 | Người thắng, giữ slot |
| `409 CLASS_FULL` | 49 | Đúng nghiệp vụ, không phải lỗi |
| `429` / `503` | 0 | Nếu có, xem cách xử lý trong `loadtest/README.md` |

> Nếu thấy đúng `số VU − NODE_CLIENT_MAX_INFLIGHT` lỗi `503` phản hồi rất nhanh
> (~200ms), đó là bulkhead `SERVICE_BUSY` chứ không phải node sập. Repo đặt
> `NODE_CLIENT_MAX_INFLIGHT=128` để đủ cho 50–100 VU; giảm xuống sẽ thấy lỗi này.

Mỗi lần race lại phải chạy `npm run loadtest:reset`. Dọn toàn bộ tài khoản
load test bằng `npm run loadtest:cleanup`.

> Không chạy race với số VU lớn hơn số tài khoản đã seed. Không dùng tunnel
> cho load test vì độ trễ/giới hạn của tunnel làm sai kết quả.

## 6. Dừng

- `Ctrl+C` ở cửa sổ tunnel (URL chết ngay).
- `Ctrl+C` ở cửa sổ `npm start` để tắt toàn bộ service.

## Lưu ý quan trọng

| Vấn đề | Chi tiết |
|---|---|
| Máy phải bật | Tunnel chạy từ máy bạn; tắt máy/mất mạng là web offline |
| URL đổi mỗi lần chạy | Quick Tunnel sinh hostname mới; muốn URL cố định cần domain + Cloudflare Named Tunnel |
| Không có SLA | Quick Tunnel bị giới hạn tần suất, không dùng cho production |
| DNS nội bộ | Một số router/ISP chặn `*.trycloudflare.com` lúc đầu; thử `ipconfig /flushdns` hoặc đổi DNS sang 1.1.1.1 |
| Neon cold start | Lần gọi đầu sau khi idle có thể chậm 1-2s; Evaluate có thể 503 ở probe đầu rồi hết |
| Tài khoản demo | Seed đặt mật khẩu `123456` cho `admin`, `sv001-003`, `gv001` — **phải đổi trước khi chia sẻ URL công khai** |
| Kafka consumer | Chỉ chạy **một** `sync-service`; chạy trùng sẽ chia partition và lệch projection |

## Đổi mật khẩu demo trước khi share

```powershell
node -e "const b=require('bcryptjs');console.log(b.hashSync(process.argv[1],10))" "MatKhauMoi123!"
```

rồi cập nhật:

```sql
UPDATE tai_khoan SET password_hash = '<hash>' WHERE username = 'admin';
```

## Khi cần deploy thật (24/7)

Chuyển sang VPS + Docker Compose + Caddy (HTTPS tự động), giữ nguyên kiến trúc
port ở trên; chỉ thay Quick Tunnel bằng reverse proxy có domain riêng.
