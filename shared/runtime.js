// shared/runtime.js
// ------------------------------------------------------------------
// Lớp bảo vệ vòng đời process dùng chung cho mọi service.
//
// Vì sao cần:
//   - Một exception không bắt được (uncaughtException) hoặc một Promise bị
//     reject không ai await (unhandledRejection) làm Node thoát ngay lập tức.
//     Với Express 4, route handler `async` bị reject cũng rơi vào trường hợp
//     này vì Express không tự bắt Promise.
//   - Process chết đột ngột có thể để lại request dở dang, socket treo, và
//     nếu không có ai khởi động lại thì service mất hẳn.
//
// Nguyên tắc:
//   1. KHÔNG nuốt lỗi rồi chạy tiếp (process có thể đang ở trạng thái hỏng).
//   2. Ghi log đầy đủ, ngừng nhận request mới, đóng tài nguyên, thoát với mã
//      1 để supervisor (concurrently/PM2/systemd) khởi động lại.
//   3. Mọi bước tắt đều có hạn cứng: không để process treo mãi khi shutdown.
//   4. Lỗi trong route được đưa về middleware JSON thay vì làm sập process.
// ------------------------------------------------------------------

const DEFAULT_SHUTDOWN_TIMEOUT_MS = Math.max(
    1000,
    Number(process.env.SHUTDOWN_TIMEOUT_MS || 10000),
);

function formatValue(value) {
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

function log(service, message, value) {
    const suffix = value === undefined ? '' : `: ${formatValue(value)}`;
    console.error(`[runtime/${service}] ${new Date().toISOString()} ${message}${suffix}`);
}

/**
 * Cài đặt lưới an toàn cho process.
 *
 * @param {object} opts
 * @param {string} opts.service Tên service (dùng cho log)
 * @param {import('http').Server} [opts.server] HTTP server để đóng khi shutdown
 * @param {() => Promise<void>|void} [opts.onShutdown] Dọn tài nguyên (Redis, pool, Kafka...)
 * @param {number} [opts.shutdownTimeoutMs]
 * @returns {{ shutdown: (reason: string, code?: number) => Promise<void>, isShuttingDown: () => boolean }}
 */
function installProcessGuards({
    service = 'service',
    server = null,
    onShutdown = null,
    shutdownTimeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
} = {}) {
    let shuttingDown = false;
    let exitCode = 0;

    const closeServer = () => new Promise(resolve => {
        if (!server || !server.listening) return resolve();
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            resolve();
        };
        try {
            server.close(finish);
            // Đóng các kết nối đang rảnh ngay; các kết nối đang xử lý có
            // thêm một khoảng ngắn trước khi bị cắt ở bước hết hạn cứng.
            if (typeof server.closeIdleConnections === 'function') {
                server.closeIdleConnections();
            }
            const forceTimer = setTimeout(() => {
                if (typeof server.closeAllConnections === 'function') {
                    server.closeAllConnections();
                }
                finish();
            }, Math.min(2000, Math.max(200, shutdownTimeoutMs - 500)));
            if (forceTimer.unref) forceTimer.unref();
        } catch {
            finish();
        }
    });

    const shutdown = async (reason, code = 0) => {
        if (shuttingDown) return;
        shuttingDown = true;
        exitCode = code;
        log(service, `bắt đầu tắt an toàn (${reason}, exit=${code})`);

        const hardTimer = setTimeout(() => {
            log(service, `quá ${shutdownTimeoutMs}ms, buộc thoát`);
            process.exit(exitCode || 1);
        }, shutdownTimeoutMs);
        if (hardTimer.unref) hardTimer.unref();

        try {
            await closeServer();
            if (typeof onShutdown === 'function') await onShutdown(reason);
            log(service, 'đã đóng tài nguyên, thoát');
        } catch (err) {
            log(service, 'lỗi khi tắt, vẫn thoát để supervisor khởi động lại', err);
        } finally {
            clearTimeout(hardTimer);
            process.exit(exitCode);
        }
    };

    process.on('SIGINT', () => shutdown('SIGINT', 0));
    process.on('SIGTERM', () => shutdown('SIGTERM', 0));

    process.on('unhandledRejection', reason => {
        log(service, 'UNHANDLED REJECTION — thoát để supervisor khởi động lại', reason);
        shutdown('unhandledRejection', 1);
    });

    process.on('uncaughtException', err => {
        log(service, 'UNCAUGHT EXCEPTION — thoát để supervisor khởi động lại', err);
        shutdown('uncaughtException', 1);
    });

    if (server) {
        // Client gửi request hỏng: trả 400 rồi đóng socket, không để lỗi
        // lan ra thành uncaughtException.
        server.on('clientError', (err, socket) => {
            if (!socket || socket.destroyed) return;
            if (err && err.code === 'ECONNRESET') {
                socket.destroy();
                return;
            }
            socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        });

        server.on('error', err => {
            log(service, 'HTTP SERVER ERROR', err);
            if (err && err.code === 'EADDRINUSE') {
                shutdown('EADDRINUSE', 1);
            }
        });
    }

    return {
        shutdown,
        isShuttingDown: () => shuttingDown,
    };
}

/**
 * Cấu hình timeout socket để một kết nối chậm không giữ tài nguyên vô hạn.
 */
function installHttpSafety(server, {
    requestTimeoutMs = Number(process.env.HTTP_REQUEST_TIMEOUT_MS || 25000),
    headersTimeoutMs = Number(process.env.HTTP_HEADERS_TIMEOUT_MS || 20000),
    keepAliveTimeoutMs = Number(process.env.HTTP_KEEP_ALIVE_TIMEOUT_MS || 65000),
} = {}) {
    if (!server) return;
    server.requestTimeout = Math.max(1000, Number(requestTimeoutMs) || 25000);
    server.headersTimeout = Math.max(1000, Number(headersTimeoutMs) || 20000);
    server.keepAliveTimeout = Math.max(1000, Number(keepAliveTimeoutMs) || 65000);
}

/**
 * Bọc route handler async cho Express 4: rejection được chuyển cho
 * middleware lỗi thay vì thành unhandledRejection.
 */
function asyncHandler(handler) {
    return function wrapped(req, res, next) {
        Promise.resolve(handler(req, res, next)).catch(next);
    };
}

/**
 * Middleware lỗi cuối cùng. Không trả stack/SQL ra client.
 */
function createErrorHandler({ service = 'service', exposeError = process.env.NODE_ENV !== 'production' } = {}) {
    return function errorHandler(err, req, res, next) {
        if (res.headersSent) return next(err);

        const status = Number(err && (err.status || err.statusCode)) || 500;

        // Lỗi do body-parser: JSON hỏng / body quá lớn.
        if (err && err.type === 'entity.parse.failed') {
            return res.status(400).json({
                error: 'Dữ liệu JSON không hợp lệ.',
                code: 'INVALID_JSON',
            });
        }
        if (err && err.type === 'entity.too.large') {
            return res.status(413).json({
                error: 'Dữ liệu gửi lên quá lớn.',
                code: 'PAYLOAD_TOO_LARGE',
            });
        }

        log(service, `lỗi xử lý ${req.method} ${req.originalUrl}`, err);

        if (status >= 500) {
            return res.status(status).json({
                error: exposeError && err && err.message
                    ? err.message
                    : 'Dịch vụ tạm thời không xử lý được yêu cầu.',
                code: (err && err.code) || 'INTERNAL_ERROR',
            });
        }

        return res.status(status).json({
            error: (err && err.message) || 'Yêu cầu không hợp lệ.',
            code: err && err.code,
        });
    };
}

/**
 * Hạn chót cho một request HTTP: quá thời gian thì trả 504 thay vì để
 * client/socket chờ mãi. Các thao tác DB vẫn có query_timeout riêng.
 */
function createRequestDeadline({
    timeoutMs = Number(process.env.REQUEST_TIMEOUT_MS || 20000),
    service = 'service',
} = {}) {
    const ms = Math.max(500, Number(timeoutMs) || 20000);
    return function requestDeadline(req, res, next) {
        const startedAt = Date.now();
        const timer = setTimeout(() => {
            if (res.headersSent) return;
            log(service, `request quá ${ms}ms: ${req.method} ${req.originalUrl}`);
            res.status(504).json({
                error: 'Yêu cầu xử lý quá lâu. Vui lòng thử lại.',
                code: 'REQUEST_TIMEOUT',
            });
        }, ms);
        if (timer.unref) timer.unref();

        const clear = () => clearTimeout(timer);
        res.once('finish', clear);
        res.once('close', clear);

        res.on('finish', () => {
            const elapsed = Date.now() - startedAt;
            if (elapsed > ms * 0.8) {
                log(service, `request chậm ${elapsed}ms: ${req.method} ${req.originalUrl}`);
            }
        });

        next();
    };
}

/**
 * Chạy một phép dò (DB/HTTP) với hạn cứng, luôn resolve thành chuỗi trạng thái.
 * Dùng cho health check: dependency treo không được làm health treo theo.
 *
 * @param {() => Promise<any>} fn
 * @param {number} ms
 * @returns {Promise<'ok'|'timeout'|string>}
 */
function probeWithTimeout(fn, ms) {
    return new Promise(resolve => {
        let settled = false;
        const finish = value => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        // Không unref: timer này ngắn và phải đảm bảo promise luôn kết thúc,
        // kể cả khi không còn tác vụ nào khác giữ event loop sống.
        const timer = setTimeout(() => finish('timeout'), Math.max(100, Number(ms) || 1500));

        Promise.resolve()
            .then(fn)
            .then(() => finish('ok'))
            .catch(err => finish(`fail: ${err.message}`));
    });
}

module.exports = {
    installProcessGuards,
    installHttpSafety,
    asyncHandler,
    createErrorHandler,
    createRequestDeadline,
    probeWithTimeout,
    DEFAULT_SHUTDOWN_TIMEOUT_MS,
};
