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

### 1.1 Process chết vì lỗi không bắt được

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

### 1.2 Background job làm sập process

Outbox publisher chạy nền. Nếu `pool.connect()` reject hoặc batch ném lỗi mà
không có `.catch()`, rejection đó không thuộc request nào → `unhandledRejection`
→ process chết. Tệ hơn, nếu hàm lên lịch không chạy lại trong `finally`, outbox
**ngừng vĩnh viễn** dù process còn sống (event kẹt PENDING, Shared DB không
được cập nhật).

### 1.3 Sập dây chuyền (Cascading Failure)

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

### 3.1 `shared/runtime.js` — lưới an toàn dùng chung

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

```
nhận tín hiệu / lỗi
   -> ngừng nhận request mới (server.close)
   -> đóng kết nối đang rảnh
   -> onShutdown(): đóng Redis / pool / Kafka / outbox / consumer
   -> process.exit(0 nếu tín hiệu, 1 nếu crash)
   -> quá SHUTDOWN_TIMEOUT_MS: buộc exit để supervisor restart
```

### 3.2 Áp dụng cho từng service

| Service | Express | Điểm đã áp dụng |
| :--- | :--- | :--- |
| `auth-service` (Gateway) | 5 | `installProcessGuards`, `installHttpSafety`, `createErrorHandler`; đã có `/api/health/live`, request deadline, circuit breaker |
| `evaluate-service` | 5 | guards, HTTP safety, error handler, `/health/live`, health probe song song có timeout, request deadline |
| `registration-service` (3 node) | 4 | guards, HTTP safety, error handler, `/health/live`, health probe song song; **toàn bộ route bọc `asyncHandler`** |
| `sync-service` | 4 | guards, HTTP safety, error handler, `/health/live`, health probe timeout; `asyncHandler` cho health |

Riêng `registration-service/routes/registrationRoutes.js` bọc cả 6 route:

```js
router.post('/register', asyncHandler(c.internalRegister));
router.post('/confirm-batch', asyncHandler(c.internalConfirmBatch));
router.post('/cancel', asyncHandler(c.internalCancel));
// ...
```

### 3.3 Outbox publisher an toàn

`registration-service/services/outboxPublisher.js` được sửa:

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

### 3.4 Bulkhead trong `auth-service/lib/nodeClient.js`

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
- Trả lỗi gần như tức thì, không xếp thêm request vào hàng đợi.
- Slot được trả trong `finally`, kể cả khi timeout/hủy.
- `snapshot()` trả thêm `inflight` và `maxInflight` để quan sát.

### 3.5 Tách liveness và readiness

Mỗi service có 2 endpoint:

| Endpoint | Ý nghĩa | Dùng cho |
| :--- | :--- | :--- |
| `/health/live` (Gateway: `/api/health/live`) | Process còn sống, **không** kiểm tra dependency | Supervisor/load balancer quyết định có restart/giữ instance |
| `/health` (Gateway: `/api/health`) | Readiness: DB, node, evaluate, Redis, outbox | Dashboard/cảnh báo; **không** dùng để giết process |

Nhờ tách 2 loại, một node khoa sập **không** làm Gateway bị đánh giá là chết và
bị loại khỏi cụm.

### 3.6 Supervisor tự khởi động lại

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

---

## 4. Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `NODE_CLIENT_MAX_INFLIGHT` | `32` | Số lời gọi đồng thời tối đa tới mỗi service |
| `REQUEST_TIMEOUT_MS` | `20000` | Hạn chót request ở registration/evaluate/sync |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | Hạn cứng cho một lần tắt an toàn |
| `HTTP_REQUEST_TIMEOUT_MS` | `25000` | Timeout socket request (registration/evaluate/sync) |
| `HTTP_HEADERS_TIMEOUT_MS` | `20000` | Timeout nhận header |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | `65000` | Giữ kết nối keep-alive |
| `HEALTH_PROBE_TIMEOUT_MS` | `1500` | Hạn cho mỗi probe trong `/health` |

---

## 5. Kiểm chứng

### 5.1 Test tự động

```bash
npm run test:runtime     # 12 test: guards, error handler, deadline, probe
npm run verify:crash     # chỉ phần process guard
npm run test:auth        # 8 test: timeout, breaker, bulkhead
npm run test:evaluate    # 12 test: điều kiện tiên quyết
npm run test:reg         # 7 test: retry deadlock, khóa Redis
npm run verify:failover
```

Kết quả mong đợi:

- `uncaughtException` → log `UNCAUGHT EXCEPTION`, exit code `1`.
- `unhandledRejection` → log `UNHANDLED REJECTION`, exit code `1`.
- `SIGTERM` → log `bắt đầu tắt an toàn`, exit code `0`.
- Bulkhead: lời gọi thứ `N+1` nhận `503 SERVICE_BUSY` trong < 100ms, mạch
  không mở.

### 5.2 Smoke test thủ công: một node crash được restart

1. Chạy hệ thống:

   ```bash
   npm start
   ```

2. Kiểm tra node còn sống:

   ```bash
   curl http://localhost:3001/health/live
   curl http://localhost:3000/api/health/live
   ```

3. Giết node CNTT bằng task manager hoặc `Ctrl+C` ở cửa sổ tương ứng.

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

### 5.3 Smoke test: lỗi code không làm sập process

Có thể mô phỏng bằng test fixture:

```bash
node shared/tests/fixtures/crash-child.js uncaught
echo $LASTEXITCODE   # 1
```

Log có dạng:

```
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
