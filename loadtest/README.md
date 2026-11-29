# Load test với Locust

Bộ test tải chạy trên **stack thật** của dự án (`docker-compose.yml`, Neon/Upstash/Aiven,
Gateway cổng `3000`). Mục đích:

- **browse**: nhiều sinh viên đăng nhập và tải dữ liệu cùng lúc (đọc tải cao).
- **race**: nhiều sinh viên cùng tranh **1 slot** của lớp `TEST01_L01` để thấy
  hệ thống chỉ cho đúng 1 người vào, không oversell.

## 1. Cài đặt

```powershell
# Python 3.12+ và Locust
pip install --user locust

# Kiểm tra
python -m locust --version
```

Stack chính phải đang chạy và `http://localhost:3000/api/health/live` trả `200`:

```powershell
docker compose ps
npm run demo:reset
```

> Chạy load test trên `localhost`, **không** chạy qua tunnel Serveo/Cloudflare.
> Tunnel thêm độ trễ và dễ bị giới hạn, làm sai kết quả đo.

## 2. Seed tài khoản load test

Mỗi VU cần một tài khoản riêng để không dính rate limit `5 request/10 giây/tài khoản`.
Script tạo tài khoản `lt0001..ltNNNN` / mã SV `LT0001..LTNNNN`, mật khẩu
`loadtest123`, ghi vào Shared DB và `loadtest/accounts.json`:

```powershell
npm run loadtest:seed                 # mặc định 50 tài khoản
npm run loadtest:seed -- --count 100
```

Seed chỉ tạo tài khoản, **không** tạo đăng ký. Chạy lại nhiều lần vẫn an toàn.

## 3. Trước mỗi lần race: trả lớp về 1 slot

```powershell
npm run loadtest:reset
```

Script đăng nhập từng tài khoản, gọi API hủy đăng ký thật cho `TEST01_L01`,
xóa cache/slot counter + rate-limit key Redis, rồi in lại sĩ số lớp.

Kỳ vọng cuối dòng:

```
Lớp TEST01_L01 (TEST01): 0/1, còn 1 slot, MO
Không còn đăng ký PENDING/CONFIRMED nào.
```

## 4. Kịch bản browse (đọc tải cao)

```powershell
npm run loadtest:ui
```

Mở <http://localhost:8089>, nhập:

| Tham số | Gợi ý |
|---|---|
| Number of users | `20` → `100` |
| Spawn rate | `5` → `20` |
| Host | đã điền `http://localhost:3000` |

Locust sẽ đăng nhập từng VU rồi gọi lần lượt:

- `GET /api/registration/classes`
- `GET /api/registration/my-classes`
- `GET /api/registration/prerequisites`
- `GET /api/registration/courses`
- `GET /api/me`

Xem biểu đồ **Total Requests per Second**, **Response Times (p95)**, bảng
**Failures**. Đây là phần thể hiện khả năng chịu tải khi nhiều người đăng nhập
và tải dữ liệu.

Chạy headless:

```powershell
python -m locust -f loadtest/locustfile.py --host http://localhost:3000 `
  --headless -u 20 -r 5 -t 30s
```

## 5. Kịch bản race (nhiều người tranh 1 slot)

```powershell
npm run loadtest:race
```

Lệnh này chạy **50 VU**, spawn rate **10/s**, warm-up **15 giây**. Trong lúc
warm-up, mỗi VU gọi nhẹ `GET /api/registration/my-classes` để mở sẵn connection
pool ở cả 3 node (nhất là KT ở region xa), rồi tất cả chờ đến mốc chung và đồng
loạt bắn `POST /api/registration/register` vào `TEST01_L01`. Sau đó VU giữ im
lặng.

Muốn xem trực quan trên web UI:

```powershell
$env:LOADTEST_MODE="race"
$env:LOADTEST_RACE_WARMUP="15"
npm run loadtest:ui
```

Chọn **50 users**, **spawn rate 10**, Start. Biểu đồ sẽ có một cú tăng RPS
đột biến đúng lúc hết warm-up.

> Nếu chọn spawn rate quá cao (50/s), chính các request warm-up cũng dồn vào
> KT và có thể gây `503 NODE_UNAVAILABLE`. Spawn rate 10/s giúp pool ấm từ từ.

### Kết quả mong đợi

Cuối phiên chạy, terminal in:

```
============================================================
 KẾT QUẢ TRANH SLOT
============================================================
 409 CLASS_FULL (đúng)           49   avg ...
 200 NHẬN SLOT                    1   avg ...
------------------------------------------------------------
 Nhận slot   : 1
 Hết chỗ     : 49
 KẾT LUẬN    : ĐÚNG - đúng 1 người nhận slot, không oversell.
============================================================
```

- `200` = người thắng, giữ slot.
- `409 CLASS_FULL` = đúng nghiệp vụ, **không phải lỗi**; trong Locust hai
  loại này đều được đánh dấu success.
- Nếu có `429 RATE_LIMITED`: tài khoản bị dùng lại quá nhanh (seed thiếu hoặc
  chạy lại race mà chưa reset).
- Nếu có `503 OVERLOADED`: Gateway chủ động chặn khi vượt
  `REGISTER_MAX_INFLIGHT` (mặc định 200). Với 50 VU thường không gặp.

### Nếu kết quả không đúng

| Hiện tượng | Nguyên nhân thường gặp |
|---|---|
| `Nhận slot: 0` | Lớp đang đầy từ lần trước → chạy `npm run loadtest:reset` |
| `Nhận slot: 0` và toàn `409` | Slot đã bị `sv001`/`sv003` hoặc tài khoản khác giữ → reset |
| Nhiều `429` | Số VU > số tài khoản, hoặc chưa xóa rate-limit → reset/seed thêm |
| Nhiều `503` | Giảm số VU hoặc tăng `REGISTER_MAX_INFLIGHT` có chủ đích |
| `503 NODE_UNAVAILABLE` | Một node (thường KT ở region xa) chậm/timeout. Kiểm tra `docker compose ps`, `GET /api/health`; tăng `NODE_READ_TIMEOUT_MS` (đang đặt `8000` trong `.env`) |
| `503 NODE_UNAVAILABLE` xuất hiện đúng `số VU − NODE_CLIENT_MAX_INFLIGHT`, phản hồi ~200ms | Bulkhead chặn bớt lời gọi đồng thời tới mỗi node (`SERVICE_BUSY`), rồi Gateway gộp thành `NODE_UNAVAILABLE`. Đặt `NODE_CLIENT_MAX_INFLIGHT` ≥ số VU (repo đang để `128`) |
| `401` | Token hết hạn/không đăng nhập được → kiểm tra `accounts.json` |

## 6. Dọn dẹp

```powershell
npm run loadtest:cleanup
```

Lệnh này reset lớp rồi **xóa** toàn bộ đăng ký, tài khoản `lt*`, sinh viên
`LT*` và `loadtest/accounts.json`. Chỉ dùng khi không cần demo tiếp.

Chỉ reset lớp, giữ tài khoản:

```powershell
npm run loadtest:reset
```

## 7. Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `LOADTEST_MODE` | `browse` | `browse` hoặc `race` |
| `LOADTEST_CLASS` | `TEST01_L01` | Lớp dùng cho race/reset |
| `LOADTEST_NODE` | `CNTT` | Node chứa lớp race |
| `LOADTEST_HOST` | `http://localhost:3000` | Gateway |
| `LOADTEST_USERS` | `50` | Số tài khoản seed |
| `LOADTEST_PASSWORD` | `loadtest123` | Mật khẩu tài khoản load test |
| `LOADTEST_RACE_WARMUP` | `0` | Giây chờ trước khi đồng loạt đăng ký |
| `LOADTEST_RACE_HOLD_SECONDS` | `120` | Giữ VU sau khi đăng ký |

Ví dụ đổi lớp race:

```powershell
$env:LOADTEST_CLASS="LHP_CNTT_01"
npm run loadtest:reset
npm run loadtest:race
```

## 8. Lưu ý

- **Không chạy race với số VU lớn hơn số tài khoản đã seed.** VU dư sẽ dừng và
  log lỗi; kết quả race không còn đủ.
- Mỗi tài khoản chỉ nên đăng ký 1 lần trong một phiên race. Muốn race lại:
  `npm run loadtest:reset`.
- `TEST01_L01` sức chứa 1, lịch thứ 2 tiết 1-3. Tài khoản load test mới chưa có
  lớp nào nên không bị trùng lịch/tiên quyết.
- Giữ chỗ `PENDING` tự hủy sau `HOLD_TTL_MINUTES` (mặc định 5 phút). Reset sớm
  vẫn hủy được bình thường.
- Đây là dữ liệu thật trên Neon/Upstash. Không nên đẩy hàng nghìn VU liên tục
  trên gói free; tăng dần 20 → 50 → 100 để quan sát.
- Locust chạy single-process. Nếu dùng `--worker`, mỗi worker đọc cùng
  `accounts.json` nên có thể trùng tài khoản; chỉ dùng distributed khi đã chia
  tài khoản riêng cho từng worker.
