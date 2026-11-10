# Chống Process Crash & Sập Dây Chuyền (Cascading Failure)

Tài liệu này mô tả lớp bảo vệ **vòng đời process** và **cô lập lỗi giữa các
service** của hệ thống đăng ký học phần phân tán.

Mục tiêu:

1. Một exception/rejection không bắt được **không làm chết âm thầm** service.
2. Service chết thì **được khởi động lại**, không kéo theo Gateway/Node khác.
3. Một service chậm/treo **không làm cạn tài nguyên** của service gọi nó.
4. Dữ liệu đăng ký vẫn đúng: thà trả lỗi còn hơn ghi sai hoặc treo vô hạn.

---

## 1. Vấn đề

### 1.1. Process chết vì lỗi không bắt được

Node.js thoát ngay khi gặp:

- `uncaughtException`: exception ném ra ngoài mọi `try/catch` (kể cả trong
  callback, timer, event handler).
- `unhandledRejection`: một Promise bị reject mà không ai `await`/`.catch()`.

Với **Express 4**, route handler `async` bị reject **không** được Express bắt.
Ví dụ:

```js
router.post('/register', async (req, res) => {
    const data = await db.query(...); // DB lỗi -> Promise reject
    res.json(data);                   // không bao giờ chạy tới đây
});
```

Express 4 không thấy lỗi này, nên nó thành `unhandledRejection` → process chết.
Chỉ cần một query lỗi là **cả node khoa sập**, mọi sinh viên đang thao tác trên
node đó mất kết nối.

### 1.2. Background job làm sập process

Outbox publisher chạy nền. Nếu `pool.connect()` reject hoặc batch ném lỗi mà
không có `.catch()`, rejection đó không thuộc request nào → `unhandledRejection`
→ process chết. Tệ hơn, nếu hàm lên lịch không chạy lại trong `finally`, outbox
**ngừng vĩnh viễn** dù process còn sống (event kẹt `PENDING`, Shared DB không
được cập nhật).

### 1.3. Sập dây chuyền (Cascading Failure)

Khi một service chậm:

- Gateway gọi không có timeout → request xếp hàng, socket/connection pool cạn.
- Service A chết → service B retry mù liên tục → B cũng cạn tài nguyên → C…
- Health check gọi dependency không có timeout → health treo → load balancer
  cho rằng **mọi** instance đều chết và loại bỏ toàn bộ.

Kết quả: một node khoa nhỏ bị chậm có thể làm **toàn hệ thống** ngừng phục vụ.

---

## 2. Nguyên tắc thiết kế

| Nguyên tắc | Cách áp dụng |
| :--- | :--- |
| Không nuốt lỗi rồi chạy tiếp | Lỗi không cứu được → log đầy đủ, đóng tài nguyên, thoát mã `1` |
| Lỗi request không được giết process | Error boundary HTTP trả JSON; `asyncHandler` cho Express 4 |
| Background job không được giết process | Bọc `try/catch/finally`, luôn lên lịch lại, `.catch()` chốt cuối |
| Không retry mù | Retry có giới hạn + backoff; circuit breaker + bulkhead |
| Fail-closed cho ghi | Thiếu node/evaluate → `503`, không ghi một nửa |
| Partial cho đọc | Aggregator trả dữ liệu node còn sống + `X-Degraded-Nodes` |
| Health không được treo | Probe song song, mỗi probe có hạn cứng |
| Supervisor phải restart | `concurrently --restart-tries -1 --restart-after 1000` |
| Tắt an toàn có hạn cứng | `SHUTDOWN_TIMEOUT_MS`, hết hạn thì buộc thoát |

---

## 3. Kiến trúc giải pháp

### 3.1. `shared/runtime.js` — lưới an toàn dùng chung

Module dùng chung cho cả 4 service, gồm:

| Hàm | Vai trò |
| :--- | :--- |
| `installProcessGuards({ service, server, onShutdown })` | Bắt `SIGINT`/`SIGTERM`, `uncaughtException`, `unhandledRejection`, `clientError`, `EADDRINUSE`; tắt an toàn rồi `process.exit(1)` khi crash |
| `installHttpSafety(server)` | Đặt `requestTimeout`, `headersTimeout`, `keepAliveTimeout` để socket chậm không giữ tài nguyên vô hạn |
| `asyncHandler(fn)` | Bọc route async cho Express 4: rejection → `next(err)` thay vì `unhandledRejection` |
| `createErrorHandler({ service })` | Middleware lỗi cuối: JSON lỗi, không lộ stack/SQL; xử lý JSON hỏng (`INVALID_JSON`) và body quá lớn (`PAYLOAD_TOO_LARGE`) |
| `createRequestDeadline({ timeoutMs })` | Quá hạn → `504 REQUEST_TIMEOUT` thay vì để client chờ mãi |
| `probeWithTimeout(fn, ms)` | Health probe có hạn cứng, luôn resolve `ok` / `timeout` / `fail: ...`, không bao giờ reject |

Thứ tự tắt an toàn:

```text
nhận tín hiệu / lỗi
   -> ngừng nhận request mới (server.close)
   -> đóng kết nối đang rảnh (closeIdleConnections)
   -> chờ tối đa ~2 giây rồi đóng toàn bộ kết nối còn lại
   -> onShutdown(): đóng Redis / pool / Kafka / outbox / consumer
   -> process.exit(0 nếu tín hiệu, 1 nếu crash)
   -> quá SHUTDOWN_TIMEOUT_MS: buộc exit để supervisor restart
```

Chi tiết:

- `SIGINT`/`SIGTERM` → exit `0`.
- `uncaughtException` / `unhandledRejection` → log đầy đủ, exit `1`.
- `clientError` với `ECONNRESET` → huỷ socket; lỗi khác → trả `400` rồi đóng.
- `EADDRINUSE` → log và tắt với exit `1`.

### 3.2. Áp dụng cho từng service

| Service | Express | Điểm đã áp dụng |
| :--- | :--- | :--- |
| `auth-service` (Gateway) | 5 | `installProcessGuards`, `installHttpSafety`, `createErrorHandler`; `/api/health/live`, request deadline, circuit breaker, bulkhead |
| `evaluate-service` | 5 | guards, HTTP safety, error handler, `/health/live`, health probe song song có timeout, request deadline |
| `registration-service` (3 node) | 4 | guards, HTTP safety, error handler, `/health/live`, health probe song song; **toàn bộ route bọc `asyncHandler`** |
| `sync-service` | 4 | guards, HTTP safety, error handler, `/health/live`, health probe timeout; `asyncHandler` cho health |

`registration-service/routes/registrationRoutes.js` bọc cả **6 route**:

```js
router.get('/classes', asyncHandler(c.getInternalClasses));
router.get('/classes/:ma_lop', asyncHandler(c.getInternalClass));
router.get('/my-classes', asyncHandler(c.getInternalMyClasses));
router.post('/register', asyncHandler(c.internalRegister));
router.post('/confirm-batch', asyncHandler(c.internalConfirmBatch));
router.post('/cancel', asyncHandler(c.internalCancel));
```

`GET /health` trong `registration-service/server.js` cũng được bọc `asyncHandler`.

Riêng Express 5 (Gateway, Evaluate) tự bắt Promise rejection của route async, nhưng
vẫn dùng `createErrorHandler` làm chốt cuối để trả JSON thống nhất.

### 3.3. Outbox publisher an toàn

`registration-service/services/outboxPublisher.js`:

- `pool.connect()` nằm **trong** `try` → DB mất kết nối không thành
  `unhandledRejection`.
- `client` được kiểm tra trước khi `ROLLBACK`/`release`.
- `running = false` luôn chạy trong `finally` → không kẹt trạng thái "đang chạy".
- `scheduleNext()` dùng:

```js
publishPendingBatch()
    .catch(err => console.error(...))
    .finally(() => scheduleNext());
```

`finally` đảm bảo **luôn lên lịch lại**, kể cả khi batch ném lỗi ngoài dự kiến.
Outbox không bao giờ tự tắt im lặng.

- Nếu Kafka chưa cấu hình hoặc chưa có pool, publisher log cảnh báo rồi **không chạy**;
  event vẫn nằm `PENDING`, không mất.
- `stopOutboxPublisher()` chờ batch hiện tại tối đa ~5 giây trước khi shutdown.

### 3.4. Bulkhead trong `auth-service/lib/nodeClient.js`

Ngoài timeout + circuit breaker, mỗi service đích có giới hạn số lời gọi đồng
thời (`NODE_CLIENT_MAX_INFLIGHT`, mặc định `32`):

```js
if (inflightFor(service) >= limitInflight) {
    throw new ServiceError('...quá tải...', {
        status: 503,
        code: 'SERVICE_BUSY',
    });
}
```

Đặc điểm:

- Kiểm tra **trước** circuit breaker → lỗi quá tải không mở mạch.
- Trả lỗi gần như tức thì (`retryAfterMs = 200`), không xếp thêm request vào hàng đợi.
- Slot được trả trong `finally`, kể cả khi timeout/huỷ.
- `snapshot()` trả thêm `inflight` và `maxInflight` để quan sát.
- Bulkhead tính **theo từng service trong từng process Gateway**, không phải tổng
  toàn hệ thống.

### 3.5. Tách liveness và readiness

| Service | Liveness | Readiness |
| :--- | :--- | :--- |
| Gateway | `GET /api/health/live` | `GET /api/health` |
| Evaluate | `GET /health/live` | `GET /health` |
| Registration (mỗi node) | `GET /health/live` | `GET /health` |
| Sync | `GET /health/live` | `GET /health` |

- **Liveness** chỉ kiểm tra process, **không** kiểm tra dependency. Dùng cho
  supervisor/load balancer quyết định có restart/giữ instance.
- **Readiness** kiểm tra DB/node/evaluate/Redis/outbox:
  - Gateway `/api/health` trả `200` kèm cờ `degraded`, `nodes`, `breakers`,
    `redis`, `evaluateService`, `sharedSyncMode`.
  - Evaluate `/health` trả `200` khi tất cả DB `ok`, ngược lại `503` `DEGRADED`.
  - Sync `/health` trả `200` khi Shared DB `ok` và consumer đang chạy (hoặc Kafka
    chưa cấu hình), ngược lại `503` `DEGRADED`.
  - Registration `/health` trả `200` kèm trạng thái từng DB, `kafka`, `redis`,
    `outboxPending` để quan sát.

Nhờ tách 2 loại, một node khoa sập **không** làm Gateway bị đánh giá là chết và
bị loại khỏi cụm.

### 3.6. Supervisor tự khởi động lại

`package.json`:

```json
"start:reg": "concurrently --restart-tries -1 --restart-after 1000 ...",
"start": "concurrently --restart-tries -1 --restart-after 1000 ..."
```

- `--restart-tries -1`: restart không giới hạn.
- `--restart-after 1000`: chờ 1 giây giữa các lần restart (tránh vòng lặp
  restart dồn dập khi lỗi cấu hình).
- **Không** dùng `--kill-others`: một service chết không được kéo các service
  khác xuống theo.
- `npm start` chạy 6 tiến trình: Gateway (3000), 3 Node (3001–3003), Evaluate
  (3004), Sync (3005).

### 3.7. Không retry mù

| Tầng | Chính sách |
|---|---|
| Gateway → Node/Evaluate | **Không** tự retry `POST`; lỗi trả về ngay. Người dùng bấm lại an toàn nhờ unique index + kiểm tra trạng thái |
| Gateway → Node (đọc) | Không retry; node lỗi bị loại khỏi kết quả (partial) hoặc fail-closed nếu là bước kiểm tra bắt buộc |
| Transaction DB | Retry có giới hạn khi `40P01`/`40001`/`55P03`, backoff + jitter (`DEADLOCK_RETRY_MAX=3`) |
| Sync Consumer | Retry tối đa `SYNC_MAX_RETRIES=5`, backoff; hết lượt thì không commit offset |
| Kafka producer | `kafkajs` retry nội bộ có giới hạn; lỗi cuối cùng làm outbox rollback |
| Circuit breaker | Chỉ cho **1 probe** ở half-open, không bắn hàng loạt |

---

## 4. Biến môi trường

| Biến | `.env.example` | Mặc định trong code | Ý nghĩa |
| :--- | ---: | ---: | :--- |
| `NODE_CLIENT_MAX_INFLIGHT` | `32` | `32` | Số lời gọi đồng thời tối đa tới **mỗi** service |
| `GATEWAY_REQUEST_TIMEOUT_MS` | `15000` | `15000` | Hạn chót toàn request tại Gateway |
| `PREREQUISITE_TIMEOUT_MS` | `3000` | `3000` | Hạn riêng cho kiểm tra tiên quyết |
| `REQUEST_TIMEOUT_MS` | `20000` | `20000` | Hạn chót request ở registration/evaluate |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | `10000` | Hạn cứng cho một lần tắt an toàn |
| `HTTP_REQUEST_TIMEOUT_MS` | `25000` | `25000` | Timeout socket request |
| `HTTP_HEADERS_TIMEOUT_MS` | `66000` | `20000` | Timeout nhận header |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | `65000` | `65000` | Giữ kết nối keep-alive |
| `HEALTH_PROBE_TIMEOUT_MS` | `1500` | `1500` | Hạn cho mỗi probe trong `/health` |

Lưu ý về `HTTP_HEADERS_TIMEOUT_MS`:

- `.env.example` đặt **66000** để lớn hơn `HTTP_KEEP_ALIVE_TIMEOUT_MS=65000`,
  tránh lỗi `ECONNRESET` khi keep-alive đóng kết nối đúng lúc header đang đến.
- Nếu biến này không được đặt, `installHttpSafety` dùng fallback `20000`. Vì vậy
  khi triển khai thật **luôn copy `.env.example`** hoặc đặt tường minh giá trị
  lớn hơn keep-alive.
- Chỉ khai báo biến này **một lần** trong `.env` (hiện `.env.example` chỉ có một dòng).

---

## 5. Kiểm chứng

### 5.1. Test tự động

```bash
npm run test:runtime     # 12/12 ĐẠT: guards, error handler, deadline, probe
npm run verify:crash     # chạy lại shared/tests/runtime.test.js (12 test, gồm process guard)
npm run test:auth        # 8/8 ĐẠT: timeout, breaker, bulkhead
npm run test:evaluate    # 12/12 ĐẠT: điều kiện tiên quyết
npm run test:reg         # 7/7 ĐẠT: retry deadlock, khóa Redis
npm run test:sync        # 6/6 ĐẠT: normalize/map event
npm run verify:failover  # 8/8 ĐẠT: mô phỏng node sập/treo
```

> `verify:crash` chạy **toàn bộ** `shared/tests/runtime.test.js`, không chỉ phần
> process guard. Nếu chỉ muốn kiểm tra process guard, xem 3 test cuối của file.

Kết quả mong đợi:

- `uncaughtException` → log `UNCAUGHT EXCEPTION`, exit code `1`.
- `unhandledRejection` → log `UNHANDLED REJECTION`, exit code `1`.
- `SIGTERM` → log `bắt đầu tắt an toàn`, exit code `0`.
- Bulkhead: lời gọi thứ `N+1` nhận `503 SERVICE_BUSY` trong < 100ms, mạch
  không mở.
- `probeWithTimeout` luôn trả `ok` / `fail: ...` / `timeout`, không reject.

### 5.2. Smoke test thủ công: một node crash được restart

1. Chạy hệ thống:

   ```bash
   npm start
   ```

2. Kiểm tra node còn sống:

   ```bash
   curl http://localhost:3001/health/live
   curl http://localhost:3000/api/health/live
   ```

3. Giết node CNTT bằng Task Manager hoặc `Ctrl+C` ở cửa sổ tương ứng.

4. Trong ~1 giây node được `concurrently` khởi động lại. Kiểm tra:

   ```bash
   curl http://localhost:3001/health/live      # 200 OK
   curl http://localhost:3000/api/health/live  # Gateway vẫn 200
   curl http://localhost:3000/api/health       # nodes.CNTT trở lại "ok"
   ```

5. Trong lúc node CNTT chết:

   - Đọc danh sách lớp **vẫn trả 200** (các node khác + header
     `X-Degraded-Nodes`).
   - Đăng ký vào lớp CNTT **trả 503**, dữ liệu không đổi (fail-closed).

### 5.3. Smoke test: lỗi code không làm sập process

Có thể mô phỏng bằng test fixture:

```bash
node shared/tests/fixtures/crash-child.js uncaught
echo $LASTEXITCODE   # PowerShell: $LASTEXITCODE = 1
```

Log có dạng:

```text
[runtime/crash-test] ... UNCAUGHT EXCEPTION — thoát để supervisor khởi động lại: Error: boom-uncaught
[runtime/crash-test] ... bắt đầu tắt an toàn (uncaughtException, exit=1)
```

---

## 6. Runbook khi có sự cố

1. **Một service restart liên tục**: xem log của service đó. Nếu là lỗi cấu
   hình (thiếu env, sai URL), sửa env rồi restart; `--restart-after 1000`
   tránh làm nóng máy nhưng không che được lỗi cấu hình.
2. **Gateway trả nhiều `SERVICE_BUSY`**: một service đích đang chậm. Kiểm tra
   `/api/health` (mục `breakers`, `inflight`). Không tăng
   `NODE_CLIENT_MAX_INFLIGHT` mù — ưu tiên xử lý service đích.
3. **`/api/health` có node `fail`**: các thao tác ghi vào node đó bị chặn
   (`503`), thao tác đọc vẫn partial. Không cần restart Gateway.
4. **Outbox `PENDING` tăng mãi**: kiểm tra Kafka (`KAFKA_BOOTSTRAP_SERVERS`,
   chứng chỉ). Outbox không mất event; khi Kafka trở lại, publisher tự gửi.
5. **Process thoát mã 1**: đây là hành vi đúng khi có lỗi không cứu được.
   Supervisor sẽ restart; điều tra stack trace trong log.
6. **Muốn ẩn chi tiết lỗi 500 ở production**: đặt `NODE_ENV=production` để
   `createErrorHandler` không trả `err.message` ra client.

---

## 7. Tệp liên quan

- `shared/runtime.js`
- `shared/tests/runtime.test.js`
- `shared/tests/fixtures/crash-child.js`
- `auth-service/server.js`
- `auth-service/lib/nodeClient.js`
- `auth-service/tests/nodeClient.test.js`
- `evaluate-service/server.js`
- `registration-service/server.js`
- `registration-service/routes/registrationRoutes.js`
- `registration-service/services/outboxPublisher.js`
- `sync-service/server.js`
- `package.json`, `.env.example`
