# Deploy nhanh để test trên Internet (Cloudflare Quick Tunnel)

Mục tiêu: đưa web ra Internet có HTTPS trong vài phút, **không cần VPS/domain**.
Phù hợp để test nội bộ; không dùng cho production.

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

```powershell
npm start
```

Kiểm tra nội bộ trước khi mở ra ngoài:

```powershell
curl.exe -s http://localhost:3000/api/health
# shared=ok, nodes ok, evaluateService=ok, redis.ready=true, degraded=false
```

## 3. Mở tunnel

```powershell
npm run tunnel
```

Output có dạng:

```
https://<ten-ngau-nhien>.trycloudflare.com
```

Mở URL đó từ điện thoại/máy khác để test thật.

## 4. Dừng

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
