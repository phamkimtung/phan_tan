# Chống treo Gateway khi một Node sập

Tài liệu này mô tả sự cố **một Node khoa (hoặc Evaluate Service) sập/treo làm Gateway
chờ rất lâu, kéo theo toàn hệ thống chậm hoặc treo**, và cách code hiện tại xử lý.

Nguyên tắc xuyên suốt: **thà từ chối một thao tác còn hơn ghi sai dữ liệu**. Vì vậy
các thao tác ghi (`register`, `confirm-all`, `cancel`) là **fail-closed** khi thiếu
dữ liệu kiểm tra; các thao tác đọc danh sách lớp là **partial** và có cảnh báo.

## 1. Triệu chứng

- Một Node (CNTT/KT/CK) chết hoặc bị treo → request đăng ký, huỷ, xem lớp quay rất
  lâu rồi mới báo lỗi.
- Càng nhiều người dùng, Gateway càng chậm: request xếp hàng, socket bị giữ, cuối
  cùng cả hệ thống (kể cả các node còn sống) đều khó dùng.
- `/api/health` chậm vì dò 3 node **tuần tự**, mỗi node 3 giây.
- Nguy hiểm hơn: lỗi khi lấy `my-classes` bị nuốt thành "sinh viên không có lớp",
  khiến bước kiểm tra trùng lịch bị bỏ qua.

## 2. Nguyên nhân gốc (trước khi sửa)

| # | Nguyên nhân | Hậu quả |
|---|---|---|
| 1 | `fetch()` gọi Node/Evaluate **không có timeout** | Node treo (process còn sống nhưng không trả lời) → request chờ vô hạn |
| 2 | `Promise.all` gom 3 node | Chỉ 1 node treo là **toàn bộ** request (kể cả danh sách lớp) bị giữ |
| 3 | Không có circuit breaker | Node đã chết vẫn bị gọi lại cho **mọi** request → mỗi request đều chờ hết timeout |
| 4 | Không giới hạn thời gian toàn request | Một luồng đăng ký gồm nhiều bước nối tiếp có thể cộng dồn thành vài chục giây |
| 5 | `.catch(() => [])` khi lấy `my-classes` | Node sập bị coi như "sinh viên không có lớp" → bỏ qua kiểm tra trùng lịch |
| 6 | `/api/health` dò tuần tự 3 × 3s | Health check chậm, load balancer dễ đánh giá sai |

## 3. Nguyên tắc xử lý

1. **Bounded latency** — mọi lời gọi ra ngoài đều có timeout hữu hạn.
2. **Fail fast** — service đã chết thì trả lỗi ngay, không gọi mạng nữa (circuit breaker).
3. **Fail-closed cho ghi** — không đủ dữ liệu để kiểm tra an toàn thì **không ghi gì cả**.
4. **Partial cho đọc** — danh sách lớp vẫn trả dữ liệu từ các node còn sống, kèm cảnh báo.
5. **Không retry mù** — Gateway không tự retry `POST`; retry chỉ có giới hạn ở tầng
   transaction DB và Sync Consumer (xem tài liệu tương ứng).

## 4. Kiến trúc giải pháp

### 4.1. `auth-service/lib/nodeClient.js`

Lớp gọi service nội bộ dùng chung cho cả 3 Node và Evaluate Service.

**a) Timeout từng lời gọi**

| Loại | Mặc định | Biến môi trường |
|---|---|---|
| `GET` node (đọc lớp, my-classes, lớp theo mã) | 2500 ms | `NODE_READ_TIMEOUT_MS` |
| `POST` node (đăng ký, xác nhận, huỷ) | 8000 ms | `NODE_WRITE_TIMEOUT_MS` |
| Evaluate Service | 2000 ms | `EVALUATE_TIMEOUT_MS` |
| Kiểm tra tiên quyết (ghi đè riêng) | 3000 ms | `PREREQUISITE_TIMEOUT_MS` |

Timeout dùng `AbortController`, **bao trọn cả thời gian đọc body**, nên một node trả
header nhanh nhưng body treo cũng bị cắt. Khi hết hạn:

```text
HTTP 504  code=UPSTREAM_TIMEOUT
```

Lưu ý: nếu client tự ngắt kết nối, lời gọi ra ngoài bị huỷ theo và trả nội bộ
`499 REQUEST_ABORTED`; trường hợp này **không** bị tính là node lỗi.

**b) Circuit breaker theo từng service**

```text
CLOSED ──(N lỗi liên tiếp)──▶ OPEN ──(hết OPEN_MS)──▶ HALF_OPEN
   ▲                                                     │
   └────────────(probe thành công)───────────────────────┘
```

- `NODE_BREAKER_FAILURES=5` lỗi liên tiếp → mở mạch.
- `NODE_BREAKER_OPEN_MS=10000` giữ mạch mở 10 giây.
- `NODE_BREAKER_HALF_OPEN_MAX=1`: sau thời gian mở chỉ cho **1 probe** đi thử.
  Trong lúc probe đang chạy, request khác nhận `retryAfterMs = 250`.
- Khi mạch mở, request **không gọi mạng**, trả ngay:

```text
HTTP 503  code=SERVICE_UNAVAILABLE  Retry-After: <giây>
```

- Probe thành công → đóng mạch; probe thất bại → mở lại thêm một chu kỳ.
- Chỉ lỗi hạ tầng mới tính: timeout, lỗi kết nối, HTTP 5xx, body không phải JSON.
  **HTTP 4xx (trùng lịch, hết chỗ, dữ liệu sai) không mở mạch** vì service vẫn khoẻ.
- Mạch lưu **trong bộ nhớ từng process Gateway**, không đồng bộ giữa các instance.
  Đây là tối ưu độ trễ, không phải nguồn sự thật.

**c) Bulkhead — giới hạn lời gọi đồng thời**

Mỗi service đích có trần `NODE_CLIENT_MAX_INFLIGHT` (mặc định `32`). Kiểm tra
**trước** circuit breaker:

```text
HTTP 503  code=SERVICE_BUSY  Retry-After: 1
```

- Lỗi quá tải **không** tính vào breaker (service không hỏng, chỉ đang bận).
- Slot được trả trong `finally`, kể cả khi timeout hoặc bị huỷ.
- `GET /api/health` trả `breakers` kèm `inflight` và `maxInflight` để quan sát.

**d) Hủy lan truyền**

Mỗi request của client có một `AbortController` (`req.signal`). Khi client đóng
tab/ngắt kết nối, Gateway huỷ luôn các `fetch` đang chờ ra Node, giải phóng socket
ngay. Health probe dùng `AbortSignal.timeout` riêng và **không** đi qua
`nodeClient`, nên không làm tăng `inflight` hay mở breaker.

### 4.2. Gateway (`auth-service/server.js`)

**a) Hạn chót toàn request — `GATEWAY_REQUEST_TIMEOUT_MS` (mặc định 15s)**

Middleware `requestDeadline` tạo `AbortController` cho mỗi request. Hết hạn:

- đặt `req.timedOut = true`;
- abort mọi lời gọi đang chờ;
- nếu chưa gửi response → trả ngay:

```text
HTTP 504  code=GATEWAY_TIMEOUT  Retry-After: 2
```

Controller kiểm tra `req.timedOut` trước khi gọi bước ghi để không ghi sau khi
client đã nhận lỗi. Đây là lưới an toàn cuối cùng; các timeout nhỏ hơn ở trên mới
là biện pháp chính.

**b) Đăng ký / xác nhận: fail-closed**

Luồng đăng ký cần biết **toàn bộ** lớp sinh viên đã đăng ký (trên cả 3 node) để
kiểm tra trùng lịch. Vì vậy:

- Lấy `my-classes` từ 3 node bằng `Promise.allSettled`.
- Nếu **bất kỳ node nào** lỗi/timeout → trả `503 NODE_UNAVAILABLE`, **không ghi gì**:

```text
Không kiểm tra được lịch học vì node KT không phản hồi.
Chưa có thay đổi nào được ghi, vui lòng thử lại sau.
```

- `resolveTargetClass` cũng fail-closed: nếu không tìm thấy lớp mà có node không
  phản hồi thì trả `503 CLASS_LOOKUP_INCOMPLETE` thay vì kết luận sai "lớp không
  tồn tại" (lớp có thể nằm đúng ở node đang sập).

`confirm-all` cũng đọc đủ 3 node trước khi xác nhận. Nếu một node sập, toàn bộ thao
tác bị chặn với `503 NODE_UNAVAILABLE`; nếu đã xác nhận được một phần ở các node
trước đó, response báo rõ phần đã xác nhận thay vì giả vờ thành công toàn bộ.

**c) Định tuyến lớp nhẹ, có cache**

`resolveTargetClass(maLop)`:

1. Đọc cache Redis `catalog:class:{maLop}` (TTL `CLASS_META_TTL_SEC=30`).
2. Cache miss → gọi song song `GET /api/registration/classes/:ma_lop` trên 3 node.
3. Tìm thấy lớp → cache metadata rồi trả về.
4. Không tìm thấy **và** có node lỗi → `503 CLASS_LOOKUP_INCOMPLETE`.
5. Không tìm thấy và cả 3 node đều trả lời bình thường → `null` (lớp không tồn tại).

Nhờ vậy một lần đăng ký không còn tải toàn bộ danh sách lớp của cả 3 node.

**d) Xem danh sách lớp: partial + cảnh báo**

- `GET /api/registration/classes`, `GET /api/registration/my-classes`:
  node lỗi bị loại khỏi kết quả, các node còn lại vẫn trả bình thường.
- Response kèm header:

```text
X-Degraded-Nodes: KT
Warning: 199 gateway "Mot so node khong phan hoi; du lieu co the chua day du"
```

- Frontend đọc header này và hiện cảnh báo.
- Nếu **tất cả node được gọi** đều lỗi → `503 ALL_NODES_UNAVAILABLE` (không trả
  mảng rỗng gây hiểu nhầm). Khi lọc `?ma_khoa=KT`, chỉ node KT được gọi; node đó
  lỗi sẽ dẫn tới `ALL_NODES_UNAVAILABLE`.

**e) Health check**

- `GET /api/health/live` — chỉ kiểm tra Gateway, **không phụ thuộc node/DB**. Dùng
  cho load balancer/supervisor để không "giết" Gateway chỉ vì một node khoa sập.
- `GET /api/health` — dò **song song**:
  - từng pool DB bằng `SELECT 1`;
  - từng node bằng `GET /api/registration/classes`;
  - Evaluate Service bằng `GET /health`;
  - mỗi probe có hạn `HEALTH_PROBE_TIMEOUT_MS` (mặc định 1500 ms);
  - trả thêm `redis`, `breakers`, `sharedSyncMode`, cờ `degraded`.

**f) Timeout socket HTTP**

`installHttpSafety` đặt `requestTimeout`, `headersTimeout`, `keepAliveTimeout` để
socket không bị giữ vô hạn. Gateway đặt `requestTimeout` tối thiểu
`GATEWAY_REQUEST_TIMEOUT_MS + 5000` (tức 20s với cấu hình mặc định), và dùng
`HTTP_KEEP_ALIVE_TIMEOUT_MS` / `HTTP_HEADERS_TIMEOUT_MS` từ môi trường.

## 5. Mã lỗi liên quan

| Mã | HTTP | Nơi phát | Ý nghĩa |
|---|---:|---|---|
| `UPSTREAM_TIMEOUT` | 504 | nodeClient | Node/Evaluate không trả lời trong hạn |
| `UPSTREAM_UNAVAILABLE` | 503 | nodeClient | Không kết nối được service |
| `UPSTREAM_BAD_RESPONSE` | 502 | nodeClient | Service trả dữ liệu không phải JSON |
| `SERVICE_UNAVAILABLE` | 503 | nodeClient | Circuit breaker đang mở |
| `SERVICE_BUSY` | 503 | nodeClient | Vượt bulkhead `NODE_CLIENT_MAX_INFLIGHT` |
| `REQUEST_ABORTED` | 499 (nội bộ) | nodeClient | Client ngắt kết nối; không tính lỗi node |
| `GATEWAY_TIMEOUT` | 504 | Gateway | Quá `GATEWAY_REQUEST_TIMEOUT_MS` |
| `NODE_UNAVAILABLE` | 503 | Gateway | Thiếu dữ liệu từ một node khi đăng ký/xác nhận |
| `CLASS_LOOKUP_INCOMPLETE` | 503 | Gateway | Không xác định được lớp vì node không phản hồi |
| `ALL_NODES_UNAVAILABLE` | 503 | Gateway | Tất cả node được gọi đều lỗi khi đọc danh sách |
| `PREREQUISITE_LOOKUP_INCOMPLETE` | 503 | Gateway | Thiếu dữ liệu node khi kiểm tra tiên quyết cho UI |

## 6. Hành vi khi từng thành phần sập

| Thành phần sập | Đăng ký / xác nhận / huỷ | Xem lớp | Ghi chú |
|---|---|---|---|
| Node không chứa lớp đích | **Chặn** (`503 NODE_UNAVAILABLE`) | Trả partial + cảnh báo | Vì không kiểm tra được trùng lịch |
| Node chứa lớp đích | **Chặn** (`503`) | Trả partial + cảnh báo | Không thể ghi vào node đã sập |
| Cả 3 node | **Chặn** (`503`) | `503 ALL_NODES_UNAVAILABLE` | Gateway vẫn sống, `/api/health/live` vẫn OK |
| Evaluate Service | **Chặn** (`503`/`504`) | Không ảnh hưởng | Không xác minh được tiên quyết → không cho ghi |
| Redis | Chạy tiếp (fail-open) | Bình thường | DB vẫn là chốt chặn cuối |
| Shared DB | Đăng ký vẫn ghi ở node, đồng bộ sau | Bình thường | Tùy `SHARED_SYNC_MODE` |

## 7. Cấu hình

```env
NODE_READ_TIMEOUT_MS=2500
NODE_WRITE_TIMEOUT_MS=8000
EVALUATE_TIMEOUT_MS=2000
PREREQUISITE_TIMEOUT_MS=3000

NODE_BREAKER_FAILURES=5
NODE_BREAKER_OPEN_MS=10000
NODE_BREAKER_HALF_OPEN_MAX=1

# Bulkhead: số lời gọi đồng thời tối đa tới MỖI service
NODE_CLIENT_MAX_INFLIGHT=32

GATEWAY_REQUEST_TIMEOUT_MS=15000
HEALTH_PROBE_TIMEOUT_MS=1500
HTTP_KEEP_ALIVE_TIMEOUT_MS=65000
HTTP_HEADERS_TIMEOUT_MS=66000
```

Gợi ý:

- Mạng nội bộ tốt: giảm `NODE_READ_TIMEOUT_MS` xuống 1000–1500 ms để phát hiện sập nhanh hơn.
- Node phải transaction nặng: tăng `NODE_WRITE_TIMEOUT_MS` nhưng **không vượt**
  `GATEWAY_REQUEST_TIMEOUT_MS` trừ hao các bước trước.
- `GATEWAY_REQUEST_TIMEOUT_MS` phải lớn hơn tổng các bước chậm nhất:
  `my-classes + resolveTarget + evaluate + node write`.
- `HTTP_HEADERS_TIMEOUT_MS` nên lớn hơn `HTTP_KEEP_ALIVE_TIMEOUT_MS`; `.env.example`
  đặt `66000` cho mục đích này.

## 8. Kiểm chứng

### 8.1. Test tự động (không cần DB/Redis)

```powershell
npm run verify:failover
# hoặc
npm run test:auth
```

Kết quả hiện tại: **8/8 ĐẠT**. Các tình huống được mô phỏng:

1. Node khoẻ → trả JSON, mạch `CLOSED`.
2. Node treo (không bao giờ trả lời) → timeout ~200ms (test), trả `504`, không treo.
3. Node chết hẳn (connection refused) → `503`; sau N lỗi mạch `OPEN`, request sau
   fail-fast dưới 80ms, `SERVICE_UNAVAILABLE`.
4. Node hồi phục → half-open probe thành công → mạch `CLOSED`.
5. Lỗi nghiệp vụ 4xx → **không** mở mạch.
6. Client ngắt kết nối → `499`, mạch vẫn `CLOSED`.
7. Evaluate Service treo → dùng timeout riêng 120ms (test), không dùng timeout write 5s.
8. Bulkhead: lời gọi vượt trần nhận `503 SERVICE_BUSY` dưới 100ms, mạch không mở.

### 8.2. Kiểm thử thủ công

```powershell
npm start
# Tab 1: đăng nhập, mở /registration.html
# Tab 2: tắt một node, ví dụ Ctrl+C process node KT
```

Kỳ vọng:

- Trang vẫn tải trong vài giây, hiện cảnh báo "Node KT đang tạm không phản hồi…".
- Danh sách lớp vẫn có dữ liệu của CNTT + CK, kèm header `X-Degraded-Nodes: KT`.
- Bấm đăng ký lớp thuộc CNTT/CK → nhận `503` rõ ràng trong vài giây, không quay vô hạn.
- `GET /api/health` trả nhanh, `nodes.KT = "fail: ..."`,
  `breakers["node:KT"].state = "OPEN"` (nếu node đã bị gọi đủ số lỗi).
- Bật lại node KT, sau ~10 giây (hoặc ngay khi probe thành công) mạch tự đóng,
  đăng ký hoạt động lại bình thường.

## 9. Đánh đổi và lưu ý

- **Circuit breaker lưu trong bộ nhớ từng process Gateway.** Nếu chạy nhiều instance,
  mỗi instance tự học trạng thái; không cần đồng bộ vì đây chỉ là tối ưu độ trễ.
- **Fail-closed làm giảm tính sẵn sàng khi có sự cố**, nhưng bảo vệ tính đúng đắn
  (không trùng lịch, không ghi vào node đã sập). Đây là lựa chọn có chủ đích.
- **Timeout không đảm bảo node chưa ghi.** Nếu node nhận request, ghi xong nhưng phản hồi
  quá hạn, Gateway trả `504` dù dữ liệu đã thay đổi. Vì vậy mọi thao tác ghi ở node đều
  idempotent (unique index + kiểm tra trạng thái) để lần thử lại không tạo bản ghi thứ hai.
- **Không retry tự động các POST** ở Gateway: retry mù có thể nhân đôi giao dịch. Người dùng
  bấm lại là an toàn nhờ các ràng buộc idempotent ở node.
- Khi mạch mở, response có `Retry-After`; frontend hiện thông báo lỗi và người dùng có
  thể thử lại sau vài giây.
