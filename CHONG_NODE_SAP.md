# Chống treo Gateway khi một Node sập

Tài liệu này mô tả sự cố **một Node khoa (hoặc Evaluate Service) sập/treo làm Gateway chờ
timeout rất lâu, kéo theo toàn hệ thống chậm hoặc treo**, và cách đã xử lý.

## 1. Triệu chứng

- Một Node (CNTT/KT/CK) chết hoặc bị treo → mọi request đăng ký, huỷ, xem lớp đều quay
  rất lâu rồi mới báo lỗi.
- Càng nhiều người dùng, Gateway càng chậm: request xếp hàng, connection/socket bị giữ,
  cuối cùng cả hệ thống (kể cả các node còn sống) đều không dùng được.
- `/api/health` cũng chậm vì dò 3 node **tuần tự**, mỗi node 3 giây.

## 2. Nguyên nhân gốc

| # | Nguyên nhân | Hậu quả |
|---|---|---|
| 1 | `fetch()` gọi Node/Evaluate **không có timeout** | Node treo (process còn sống nhưng không trả lời) → request chờ vô hạn |
| 2 | `Promise.all` gom 3 node | Chỉ 1 node treo là **toàn bộ** request (kể cả danh sách lớp) bị giữ |
| 3 | Không có circuit breaker | Node đã chết vẫn bị gọi lại cho **mọi** request → mỗi request đều phải chờ hết timeout |
| 4 | Không giới hạn thời gian toàn request | Một luồng đăng ký gồm nhiều bước nối tiếp có thể cộng dồn thành vài chục giây |
| 5 | `.catch(() => [])` khi lấy `my-classes` | Node sập bị coi như "sinh viên không có lớp" → **bỏ qua kiểm tra trùng lịch** (lỗi đúng đắn dữ liệu) |
| 6 | `/api/health` dò tuần tự 3 × 3s | Health check chậm, load balancer dễ đánh giá sai |

## 3. Nguyên tắc xử lý

1. **Bounded latency** — mọi lời gọi ra ngoài đều có timeout hữu hạn.
2. **Fail fast** — service đã chết thì trả lỗi ngay, không gọi mạng nữa (circuit breaker).
3. **Fail-closed cho ghi** — không đủ dữ liệu để kiểm tra an toàn thì **không ghi gì cả**.
4. **Partial cho đọc** — danh sách lớp vẫn trả về từ các node còn sống, kèm cảnh báo.

## 4. Kiến trúc giải pháp

### 4.1. `auth-service/lib/nodeClient.js`

Lớp gọi service nội bộ dùng chung cho cả 3 Node và Evaluate Service.

**a) Timeout từng lời gọi**

| Loại | Mặc định | Biến môi trường |
|---|---|---|
| `GET` node (đọc lớp, my-classes) | 2500 ms | `NODE_READ_TIMEOUT_MS` |
| `POST` node (đăng ký, xác nhận, huỷ) | 8000 ms | `NODE_WRITE_TIMEOUT_MS` |
| Evaluate Service | 2000 ms | `EVALUATE_TIMEOUT_MS` |

Timeout dùng `AbortController`, **bao trọn cả thời gian đọc body**, nên một node trả header
nhanh nhưng body treo cũng bị cắt. Khi hết hạn:

```
HTTP 504  code=UPSTREAM_TIMEOUT
```

**b) Circuit breaker theo từng service**

```
CLOSED ──(N lỗi liên tiếp)──▶ OPEN ──(hết OPEN_MS)──▶ HALF_OPEN
   ▲                                                     │
   └────────────(probe thành công)───────────────────────┘
```

- `NODE_BREAKER_FAILURES=5` lỗi liên tiếp → mở mạch.
- `NODE_BREAKER_OPEN_MS=10000` giữ mạch mở 10 giây.
- Khi mạch mở, request **không gọi mạng**, trả ngay:

```
HTTP 503  code=SERVICE_UNAVAILABLE  Retry-After: <giây>
```

- Hết thời gian, cho **1 probe** đi thử. Thành công → đóng mạch; thất bại → mở lại.
- Chỉ lỗi hạ tầng mới tính: timeout, lỗi kết nối, HTTP 5xx, body không phải JSON.
  **HTTP 4xx (trùng lịch, hết chỗ, dữ liệu sai) không mở mạch** vì service vẫn khoẻ.

**c) Hủy lan truyền**

Mỗi request của client có một `AbortController`. Khi client đóng tab/ngắt kết nối,
Gateway hủy luôn các `fetch` đang chờ ra Node, giải phóng socket ngay. Trường hợp này
trả `499 REQUEST_ABORTED` nội bộ và **không** bị tính là node lỗi.

### 4.2. Gateway (`auth-service/server.js`)

**a) Hạn chót toàn request — `GATEWAY_REQUEST_TIMEOUT_MS` (mặc định 15s)**

Middleware `requestDeadline` đặt một `AbortController` cho mỗi request. Hết hạn:

- Abort mọi lời gọi đang chờ.
- Nếu chưa gửi response → trả `504 GATEWAY_TIMEOUT` ngay, kèm `Retry-After`.

Đây là lưới an toàn cuối cùng; các timeout nhỏ hơn ở trên mới là biện pháp chính.

**b) Đăng ký / xác nhận: fail-closed**

Luồng đăng ký cần biết **toàn bộ** lớp sinh viên đã đăng ký để kiểm tra trùng lịch. Vì vậy:

- Lấy `my-classes` từ 3 node bằng `Promise.allSettled`.
- Nếu **bất kỳ node nào** lỗi/timeout → trả `503 NODE_UNAVAILABLE`, **không ghi gì**:

```
Không kiểm tra được lịch học vì node KT không phản hồi.
Chưa có thay đổi nào được ghi, vui lòng thử lại sau.
```

- `resolveTargetClass` cũng fail-closed: nếu không tìm thấy lớp mà có node không phản hồi
  thì trả `503 CLASS_LOOKUP_INCOMPLETE` thay vì kết luận sai "lớp không tồn tại"
  (lớp có thể nằm đúng ở node đang sập).

**c) Xem danh sách lớp: partial + cảnh báo**

- `GET /api/registration/classes`, `GET /api/registration/my-classes`:
  node lỗi bị loại khỏi kết quả, các node còn lại vẫn trả bình thường.
- Response kèm header:

```
X-Degraded-Nodes: KT
Warning: 199 gateway "Mot so node khong phan hoi; du lieu co the chua day du"
```

- Frontend đọc header này và hiện cảnh báo một lần.
- Nếu **cả 3 node** đều lỗi → `503 ALL_NODES_UNAVAILABLE` (không trả mảng rỗng gây hiểu nhầm).

**d) Health check**

- `GET /api/health/live` — chỉ kiểm tra Gateway, **không phụ thuộc node/DB**. Dùng cho load
  balancer để không "giết" Gateway chỉ vì một node khoa sập.
- `GET /api/health` — dò **song song**, mỗi node tối đa `HEALTH_PROBE_TIMEOUT_MS` (1.5s),
  kèm trạng thái circuit breaker và cờ `degraded`.

**e) Timeout socket HTTP**

`keepAliveTimeout`, `headersTimeout`, `requestTimeout` của server được đặt tường minh để
socket không bị giữ vô hạn.

## 5. Hành vi khi từng thành phần sập

| Thành phần sập | Đăng ký / huỷ | Xem lớp | Ghi chú |
|---|---|---|---|
| Node không chứa lớp đích | **Chặn** (`503 NODE_UNAVAILABLE`) | Trả partial + cảnh báo | Vì không kiểm tra được trùng lịch |
| Node chứa lớp đích | **Chặn** (`503`) | Trả partial + cảnh báo | Không thể ghi vào node đã sập |
| Cả 3 node | **Chặn** (`503`) | `503 ALL_NODES_UNAVAILABLE` | Gateway vẫn sống, `/health/live` vẫn OK |
| Evaluate Service | **Chặn** (`503`/`504`) | Không ảnh hưởng | Không xác minh được tiên quyết → không cho đăng ký |
| Redis | Chạy tiếp (fail-open) | Bình thường | DB vẫn là chốt chặn cuối |
| Shared DB | Đăng ký vẫn ghi ở node, đồng bộ sau | Bình thường | Tùy `SHARED_SYNC_MODE` |

Nguyên tắc: **thà từ chối một thao tác còn hơn ghi sai dữ liệu**.

## 6. Cấu hình

```env
NODE_READ_TIMEOUT_MS=2500
NODE_WRITE_TIMEOUT_MS=8000
EVALUATE_TIMEOUT_MS=2000

NODE_BREAKER_FAILURES=5
NODE_BREAKER_OPEN_MS=10000
NODE_BREAKER_HALF_OPEN_MAX=1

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

## 7. Kiểm chứng

### 7.1. Test tự động (không cần DB/Redis)

```powershell
npm run verify:failover
# hoặc
npm run test:auth
```

Các tình huống được mô phỏng:

1. Node khoẻ → trả JSON, mạch CLOSED.
2. Node treo (không bao giờ trả lời) → timeout ~200ms (test), trả `504`, không treo.
3. Node chết hẳn (connection refused) → `503`; sau N lỗi mạch OPEN, request sau fail-fast
   dưới 80ms, `Retry-After` được set.
4. Node hồi phục → half-open probe thành công → mạch CLOSED.
5. Lỗi nghiệp vụ 4xx → **không** mở mạch.
6. Client ngắt kết nối → `499`, mạch vẫn CLOSED (không oan cho node).
7. Evaluate Service treo → timeout riêng 120ms (test), không dùng timeout write 5s.

### 7.2. Kiểm thử thủ công

```powershell
npm start
# Tab 1: đăng nhập, mở /registration.html
# Tab 2: tắt một node, ví dụ Ctrl+C process node KT (hoặc npm run start:kt rồi Ctrl+C)
```

Kỳ vọng:

- Trang vẫn tải trong ~2–3 giây, hiện cảnh báo "Node KT đang tạm không phản hồi…".
- Danh sách lớp vẫn có dữ liệu của CNTT + CK.
- Bấm đăng ký lớp thuộc CNTT/CK → nhận `503` rõ ràng **trong vài giây**, không quay vô hạn.
- `GET /api/health` trả nhanh, `nodes.KT = fail…`, `breakers["node:KT"].state = "OPEN"`.
- Bật lại node KT, sau ~10 giây (hoặc ngay khi có 1 probe thành công) mạch tự đóng,
  đăng ký hoạt động lại bình thường.

### 7.3. Kết quả đo thực tế

Mô phỏng node KT **treo** (nhận TCP nhưng không bao giờ trả lời) và dùng `sv001`:

| Thao tác | Trước khi sửa | Sau khi sửa |
|---|---|---|
| `GET /api/registration/classes` | treo vô hạn | `200` sau **2.5s**, header `X-Degraded-Nodes: KT` |
| `POST /api/registration/register` | treo vô hạn | `503` sau **2.7s**, dữ liệu **không đổi** (fail-closed) |
| Request thứ 6 (sau 5 lỗi) | vẫn chờ 2.5s | **167ms** (mạch OPEN, fail-fast) |
| `GET /api/health` | 3 node × 3s tuần tự | ~2s, dò song song |

Mô phỏng node KT **chết hẳn** (connection refused): đăng ký trả `503` sau **345ms**.

## 8. Đánh đổi và lưu ý

- **Circuit breaker lưu trong bộ nhớ từng process Gateway.** Nếu chạy nhiều instance,
  mỗi instance tự học trạng thái; không cần đồng bộ vì đây chỉ là tối ưu độ trễ.
- **Fail-closed làm giảm tính sẵn sàng khi có sự cố**, nhưng bảo vệ tính đúng đắn
  (không trùng lịch, không ghi vào node đã sập). Đây là lựa chọn có chủ đích.
- **Timeout không đảm bảo node chưa ghi.** Nếu node nhận request, ghi xong nhưng phản hồi
  quá hạn, Gateway trả `504` dù dữ liệu đã thay đổi. Vì vậy mọi thao tác ghi ở node đều
  idempotent (unique index + kiểm tra trạng thái) để lần thử lại không tạo bản ghi thứ hai.
- **Không retry tự động các POST** ở Gateway: retry mù có thể nhân đôi giao dịch. Người dùng
  bấm lại là an toàn nhờ các ràng buộc idempotent ở node.
- Khi mạch OPEN, response có `Retry-After`; frontend hiện thông báo lỗi và người dùng có
  thể thử lại sau vài giây.
