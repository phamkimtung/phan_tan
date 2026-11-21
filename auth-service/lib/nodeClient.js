// auth-service/lib/nodeClient.js
// ------------------------------------------------------------------
// Gọi các service nội bộ (3 Node khoa + Evaluate Service) an toàn:
//
//   - MỌI lời gọi đều có timeout. Trước đây fetch() không có timeout nên
//     một Node "treo" (process còn sống nhưng không trả lời, hoặc mạng bị
//     blackhole) làm request của Gateway chờ vô hạn. Chỉ vài chục request
//     như vậy là cạn socket/connection pool -> treo toàn hệ thống.
//   - Circuit breaker theo từng service: sau N lỗi liên tiếp thì mở mạch,
//     các request sau FAIL FAST (không gọi mạng) trong một khoảng thời gian,
//     rồi thử lại 1 probe (half-open). Nhờ vậy Node sập không kéo Gateway
//     chậm theo.
//   - Phân biệt rõ lỗi để tầng trên quyết định:
//       UPSTREAM_TIMEOUT / UPSTREAM_UNAVAILABLE -> 503/504, fail-closed.
//     4xx của upstream KHÔNG bị tính là lỗi hạ tầng (service vẫn sống).
//   - Client ngắt kết nối -> hủy luôn lời gọi ra ngoài (REQUEST_ABORTED).
// ------------------------------------------------------------------

const DEFAULT_READ_TIMEOUT_MS = Number(process.env.NODE_READ_TIMEOUT_MS || 2500);
const DEFAULT_WRITE_TIMEOUT_MS = Number(process.env.NODE_WRITE_TIMEOUT_MS || 8000);
const DEFAULT_EVALUATE_TIMEOUT_MS = Number(process.env.EVALUATE_TIMEOUT_MS || 2000);

const DEFAULT_FAILURE_THRESHOLD = Number(process.env.NODE_BREAKER_FAILURES || 5);
const DEFAULT_OPEN_MS = Number(process.env.NODE_BREAKER_OPEN_MS || 10000);
const DEFAULT_HALF_OPEN_MAX = Number(process.env.NODE_BREAKER_HALF_OPEN_MAX || 1);
// Bulkhead: giới hạn số lời gọi đồng thời tới mỗi service. Khi service chậm,
// request xếp hàng sẽ dồn ứ; chặn sớm (503 SERVICE_BUSY) bảo vệ Gateway và
// tránh khuếch đại tải sang service đang yếu.
const DEFAULT_MAX_INFLIGHT = Math.max(1, Number(process.env.NODE_CLIENT_MAX_INFLIGHT || 32));
// Load balancing active-active: bật mặc định. Đặt NODE_CLIENT_BALANCED=false
// để quay lại failover thuần theo thứ tự khai báo URL.
const BALANCE_DEFAULT = String(process.env.NODE_CLIENT_BALANCED || 'true').toLowerCase() !== 'false';

const STATES = {
    CLOSED: 'CLOSED',
    OPEN: 'OPEN',
    HALF_OPEN: 'HALF_OPEN',
};

class ServiceError extends Error {
    constructor(message, { status = 502, code = 'UPSTREAM_ERROR', service = null, cause } = {}) {
        super(message);
        this.name = 'ServiceError';
        this.status = status;
        this.code = code;
        this.service = service;
        if (cause) this.cause = cause;
    }
}

class CircuitBreaker {
    constructor(name, {
        failureThreshold = DEFAULT_FAILURE_THRESHOLD,
        openMs = DEFAULT_OPEN_MS,
        halfOpenMax = DEFAULT_HALF_OPEN_MAX,
    } = {}) {
        this.name = name;
        this.failureThreshold = Math.max(1, Number(failureThreshold) || 5);
        this.openMs = Math.max(100, Number(openMs) || 10000);
        this.halfOpenMax = Math.max(1, Number(halfOpenMax) || 1);

        this.state = STATES.CLOSED;
        this.failures = 0;
        this.openedAt = null;
        this.openedUntil = 0;
        this.probeInFlight = 0;
        this.lastError = null;
        this.lastTransitionAt = null;
    }

    /**
     * Xin phép gọi service. Trả { ok: false } khi mạch đang mở.
     * @param {number} [now]
     */
    tryAcquire(now = Date.now()) {
        if (this.state === STATES.OPEN) {
            if (now < this.openedUntil) {
                return { ok: false, retryAfterMs: Math.max(0, this.openedUntil - now) };
            }
            this.transition(STATES.HALF_OPEN, now);
            this.probeInFlight = 0;
        }

        if (this.state === STATES.HALF_OPEN) {
            if (this.probeInFlight >= this.halfOpenMax) {
                return { ok: false, retryAfterMs: 250 };
            }
            this.probeInFlight += 1;
            return { ok: true, probe: true };
        }

        return { ok: true, probe: false };
    }

    /**
     * Ghi nhận kết quả. outcome = 'success' | 'failure' | null (bỏ qua).
     * @param {'success'|'failure'|null} outcome
     */
    record(outcome, error = null) {
        if (this.state === STATES.HALF_OPEN) {
            this.probeInFlight = Math.max(0, this.probeInFlight - 1);
        }
        if (!outcome) return;

        if (outcome === 'success') {
            this.failures = 0;
            this.lastError = null;
            if (this.state === STATES.HALF_OPEN) this.transition(STATES.CLOSED);
            return;
        }

        this.lastError = error ? error.message : 'unknown error';
        this.failures += 1;

        if (this.state === STATES.HALF_OPEN) {
            // Probe thất bại -> mở lại, chờ thêm một chu kỳ.
            this.transition(STATES.OPEN);
            this.openedUntil = Date.now() + this.openMs;
            this.failures = 0;
            return;
        }

        if (this.failures >= this.failureThreshold) {
            this.transition(STATES.OPEN);
            this.openedUntil = Date.now() + this.openMs;
        }
    }

    transition(next, now = Date.now()) {
        if (this.state === next) return;
        this.state = next;
        this.lastTransitionAt = now;
        if (next === STATES.OPEN) this.openedAt = now;
    }

    snapshot(now = Date.now()) {
        return {
            name: this.name,
            state: this.state,
            failures: this.failures,
            openForMs: this.state === STATES.OPEN ? Math.max(0, this.openedUntil - now) : 0,
            lastError: this.lastError,
            lastTransitionAt: this.lastTransitionAt
                ? new Date(this.lastTransitionAt).toISOString()
                : null,
        };
    }
}

function createServiceError(status, message, code, service, cause) {
    return new ServiceError(message, { status, code, service, cause });
}

function timeoutFor(method) {
    return String(method || 'GET').toUpperCase() === 'GET'
        ? DEFAULT_READ_TIMEOUT_MS
        : DEFAULT_WRITE_TIMEOUT_MS;
}

function createNodeClient({
    nodes = {},
    evaluateUrl = '',
    readTimeoutMs = DEFAULT_READ_TIMEOUT_MS,
    writeTimeoutMs = DEFAULT_WRITE_TIMEOUT_MS,
    evaluateTimeoutMs = DEFAULT_EVALUATE_TIMEOUT_MS,
    breaker = {},
    maxInflight = DEFAULT_MAX_INFLIGHT,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (typeof fetchImpl !== 'function') {
        throw new Error('Môi trường Node hiện tại không có fetch (cần Node 18+).');
    }

    const breakers = new Map();
    const inFlight = new Map();
    const limitInflight = Math.max(1, Number(maxInflight) || DEFAULT_MAX_INFLIGHT);
    const defaults = {
        failureThreshold: breaker.failureThreshold,
        openMs: breaker.openMs,
        halfOpenMax: breaker.halfOpenMax,
    };

    function breakerFor(service) {
        if (!service) return null;
        if (!breakers.has(service)) {
            breakers.set(service, new CircuitBreaker(service, defaults));
        }
        return breakers.get(service);
    }

    function inflightFor(service) {
        return inFlight.get(service) || 0;
    }

    // Một khoa có thể có nhiều endpoint (chính/phụ) theo thứ tự ưu tiên.
    // Cấu hình cũ truyền string -> vẫn là 1 endpoint, giữ nguyên tên breaker.
    function endpointsFor(nodeName) {
        const value = nodes[nodeName];
        if (!value) return [];
        const list = Array.isArray(value) ? value : [value];
        return list.filter(Boolean).map((url, index) => ({ url, index }));
    }

    function nodeServiceName(nodeName, endpointCount, index) {
        // Tương thích ngược: 1 endpoint thì snapshot vẫn là 'node:CNTT'.
        return endpointCount <= 1 ? `node:${nodeName}` : `node:${nodeName}:${index}`;
    }

    const UNREACHABLE_CODES = new Set([
        'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH',
    ]);

    function isSafeToRetryWrite(err, service) {
        if (!err) return false;
        // Breaker mở: request() fail-fast, chắc chắn chưa gọi mạng.
        if (err.code === 'SERVICE_UNAVAILABLE') {
            const circuit = breakerFor(service);
            return Boolean(circuit && circuit.state === STATES.OPEN);
        }
        if (err.code !== 'UPSTREAM_UNAVAILABLE') return false;
        // Connection refused / DNS lỗi: process đích không nhận được request.
        const fetchError = err.cause;
        const sysError = fetchError && fetchError.cause;
        const code = (sysError && sysError.code) || (fetchError && fetchError.code);
        return UNREACHABLE_CODES.has(code);
    }

    function hasIdempotencyKey(options) {
        const headers = options && options.headers;
        if (!headers || typeof headers !== 'object') return false;
        const entry = Object.keys(headers).find(
            key => key.toLowerCase() === 'x-idempotency-key',
        );
        return Boolean(entry && headers[entry]);
    }

    function canFailOver(err, method, service, options = {}) {
        if (!err) return false;
        if (['REQUEST_ABORTED', 'NODE_NOT_CONFIGURED'].includes(err.code)) return false;

        // Node chết hẳn -> an toàn thử endpoint khác, kể cả POST (đăng ký).
        if (isSafeToRetryWrite(err, service)) return true;

        if (err.code === 'SERVICE_BUSY') return false;
        if (err.status >= 400 && err.status < 500) return false;

        const upper = String(method || 'GET').toUpperCase();
        if (upper === 'GET' || upper === 'HEAD') return true;

        // Timeout/5xx là lỗi mơ hồ với write. Chỉ retry khi request mang
        // idempotency key — node sẽ trả lại kết quả cũ thay vì ghi lại.
        return hasIdempotencyKey(options);
    }

    // Khởi tạo breaker cho MỌI endpoint (kể cả standby chưa từng được gọi)
    // để /api/health thấy đầy đủ trạng thái cụm node.
    Object.keys(nodes).forEach((nodeName) => {
        const endpoints = endpointsFor(nodeName);
        endpoints.forEach((item) => {
            breakerFor(nodeServiceName(nodeName, endpoints.length, item.index));
        });
    });

    /**
     * Gọi một URL JSON với timeout + circuit breaker + bulkhead.
     *
     * @param {object} opts
     * @param {string} opts.service Tên service (dùng cho breaker/log)
     * @param {string} opts.url
     * @param {string} [opts.method]
     * @param {object} [opts.headers]
     * @param {string} [opts.body]
     * @param {number} [opts.timeoutMs]
     * @param {AbortSignal} [opts.signal] Tín hiệu hủy từ request của client
     * @returns {Promise<any>}
     */
    async function request({
        service,
        url,
        method = 'GET',
        headers,
        body,
        timeoutMs,
        signal,
    }) {
        const circuit = breakerFor(service);

        // Bulkhead trước cả circuit breaker: service đang có quá nhiều lời gọi
        // đồng thời thì từ chối ngay, không xếp thêm request vào hàng đợi.
        // Lỗi này KHÔNG tính vào breaker (không phải service hỏng).
        if (service && inflightFor(service) >= limitInflight) {
            const err = createServiceError(
                503,
                `Dịch vụ ${service} đang quá tải (${limitInflight} lời gọi đồng thời). Vui lòng thử lại.`,
                'SERVICE_BUSY',
                service,
            );
            err.retryAfterMs = 200;
            throw err;
        }

        const gate = circuit ? circuit.tryAcquire() : { ok: true };
        if (!gate.ok) {
            const err = createServiceError(
                503,
                `Dịch vụ ${service} đang tạm ngắt kết nối (circuit open). Thử lại sau ${Math.ceil(gate.retryAfterMs / 1000)}s.`,
                'SERVICE_UNAVAILABLE',
                service,
            );
            err.retryAfterMs = gate.retryAfterMs;
            throw err;
        }

        const upperMethod = String(method || 'GET').toUpperCase();
        const ms = Math.max(50, Number(timeoutMs)
            || (service === 'evaluate' ? evaluateTimeoutMs
                : upperMethod === 'GET' ? readTimeoutMs : writeTimeoutMs));

        const controller = new AbortController();
        let timedOut = false;
        let callerAborted = false;

        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, ms);
        if (timer.unref) timer.unref();

        const onCallerAbort = () => {
            callerAborted = true;
            controller.abort();
        };
        if (signal) {
            if (signal.aborted) onCallerAbort();
            else signal.addEventListener('abort', onCallerAbort, { once: true });
        }

        let outcome = null;
        if (service) inFlight.set(service, inflightFor(service) + 1);

        try {
            const response = await fetchImpl(url, {
                method: upperMethod,
                headers: { Accept: 'application/json', ...(headers || {}) },
                body,
                signal: controller.signal,
                redirect: 'error',
            });

            const raw = await response.text();
            let payload = null;
            if (raw) {
                try {
                    payload = JSON.parse(raw);
                } catch {
                    payload = null;
                }
            }

            if (!response.ok) {
                // 5xx là lỗi hạ tầng; 4xx là nghiệp vụ (service vẫn khỏe).
                outcome = response.status >= 500 ? 'failure' : 'success';
                const message = (payload && (payload.error || payload.message))
                    || `Dịch vụ ${service} trả về ${response.status}`;
                throw createServiceError(
                    response.status,
                    message,
                    (payload && payload.code) || 'UPSTREAM_ERROR',
                    service,
                );
            }

            if (raw && payload === null) {
                outcome = 'failure';
                throw createServiceError(
                    502,
                    `Dịch vụ ${service} trả về dữ liệu không phải JSON.`,
                    'UPSTREAM_BAD_RESPONSE',
                    service,
                );
            }

            outcome = 'success';
            return payload;
        } catch (err) {
            if (err instanceof ServiceError) throw err;

            if (timedOut) {
                outcome = 'failure';
                throw createServiceError(
                    504,
                    `Dịch vụ ${service} không phản hồi sau ${ms}ms.`,
                    'UPSTREAM_TIMEOUT',
                    service,
                    err,
                );
            }

            if (callerAborted || (signal && signal.aborted)) {
                // Client bỏ đi, không phải node lỗi -> không mở mạch.
                outcome = null;
                throw createServiceError(
                    499,
                    'Yêu cầu đã bị hủy.',
                    'REQUEST_ABORTED',
                    service,
                    err,
                );
            }

            outcome = 'failure';
            throw createServiceError(
                503,
                `Không kết nối được ${service}.`,
                'UPSTREAM_UNAVAILABLE',
                service,
                err,
            );
        } finally {
            clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onCallerAbort);
            if (service) {
                const next = inflightFor(service) - 1;
                if (next <= 0) inFlight.delete(service);
                else inFlight.set(service, next);
            }
            if (circuit) circuit.record(outcome);
        }
    }

    function nodeUrl(nodeName, endpoint) {
        const endpoints = endpointsFor(nodeName);
        if (endpoints.length === 0) {
            throw createServiceError(
                500,
                `Không cấu hình URL cho node ${nodeName}.`,
                'NODE_NOT_CONFIGURED',
                `node:${nodeName}`,
            );
        }
        return `${endpoints[0].url}${endpoint}`;
    }

    /**
     * Gọi Node khoa. timeoutMs mặc định: GET 2.5s, POST 8s.
     */
    async function callNode(nodeName, endpoint, options = {}) {
        const endpoints = endpointsFor(nodeName);
        if (endpoints.length === 0) {
            throw createServiceError(
                500,
                `Không cấu hình URL cho node ${nodeName}.`,
                'NODE_NOT_CONFIGURED',
                `node:${nodeName}`,
            );
        }

        // Một endpoint: giữ nguyên hành vi/tên breaker cũ.
        if (endpoints.length === 1) {
            return request({
                service: nodeServiceName(nodeName, 1, 0),
                url: `${endpoints[0].url}${endpoint}`,
                ...options,
            });
        }

        // Load balancing: chọn endpoint đang có ít request đang bay nhất.
        // Chỉ áp dụng cho request có thể retry an toàn (GET hoặc POST có
        // idempotency key). Các endpoint breaker OPEN bị đẩy xuống cuối để
        // request() fail-fast rồi canFailOver() chuyển tiếp.
        let candidates = endpoints;
        const upperMethod = String(options.method || 'GET').toUpperCase();
        const retrySafe = upperMethod === 'GET' || upperMethod === 'HEAD'
            || hasIdempotencyKey(options);
        const balanced = options.balanced === undefined ? BALANCE_DEFAULT : options.balanced;
        if (balanced !== false && retrySafe) {
            const serviceOf = item => nodeServiceName(nodeName, endpoints.length, item.index);
            const isOpen = (item) => {
                const circuit = breakerFor(serviceOf(item));
                return Boolean(circuit && circuit.state === STATES.OPEN);
            };
            const healthy = endpoints.filter(item => !isOpen(item));
            if (healthy.length > 0) {
                const inflated = [...healthy].sort((a, b) =>
                    inflightFor(serviceOf(a)) - inflightFor(serviceOf(b)) || a.index - b.index
                );
                candidates = [...inflated, ...endpoints.filter(item => isOpen(item))];
            }
        }

        // Thử theo thứ tự đã chọn, success thì dừng ngay.
        let lastError = null;
        for (const item of candidates) {
            const service = nodeServiceName(nodeName, endpoints.length, item.index);
            try {
                return await request({
                    service,
                    url: `${item.url}${endpoint}`,
                    ...options,
                });
            } catch (err) {
                lastError = err;
                if (!canFailOver(err, options.method, service, options)) throw err;
            }
        }
        throw lastError;
    }

    /**
     * Gọi Evaluate Service. timeoutMs mặc định 2s (đây là bước kiểm tra
     * tiên quyết trong luồng đăng ký, không được phép treo lâu).
     */
    function callEvaluate(endpoint, options = {}) {
        if (!evaluateUrl) {
            throw createServiceError(
                503,
                'Evaluate Service chưa được cấu hình.',
                'EVALUATE_NOT_CONFIGURED',
                'evaluate',
            );
        }
        return request({
            service: 'evaluate',
            url: `${evaluateUrl}${endpoint}`,
            ...options,
        });
    }

    function snapshot() {
        const services = {};
        for (const [name, circuit] of breakers.entries()) {
            services[name] = {
                ...circuit.snapshot(),
                inflight: inflightFor(name),
                maxInflight: limitInflight,
            };
        }
        return services;
    }

    function reset() {
        breakers.clear();
    }

    return {
        request,
        callNode,
        callEvaluate,
        snapshot,
        reset,
        nodeUrl,
    };
}

module.exports = {
    createNodeClient,
    CircuitBreaker,
    ServiceError,
    STATES,
    DEFAULT_READ_TIMEOUT_MS,
    DEFAULT_WRITE_TIMEOUT_MS,
    DEFAULT_EVALUATE_TIMEOUT_MS,
    DEFAULT_MAX_INFLIGHT,
};
