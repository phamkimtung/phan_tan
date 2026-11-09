// registration-service/lib/concurrency.js
// ------------------------------------------------------------------
// Các tiện ích chống tranh chấp khi lượng truy cập lớn:
//   - withStudentLock: khóa phân tán theo mã SV (Redis SET NX PX) để chặn
//     double-submit / 2 request đồng thời của cùng một sinh viên, kể cả
//     khi request rơi vào các process/node khác nhau.
//   - beginTransaction: đặt lock_timeout + statement_timeout cho transaction
//     để một request chậm không kéo sập cả pool kết nối Neon.
//   - isOverloadError: nhận diện lỗi nghẽn để trả 503/429 thay vì treo.
// ------------------------------------------------------------------
const crypto = require('crypto');
const { getRedis, runScript, withTimeout } = require('../../shared/redis');

const CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);
const LOCK_TTL_MS = Number(process.env.STUDENT_LOCK_TTL_MS || 5000);
const DB_LOCK_TIMEOUT_MS = Number(process.env.DB_LOCK_TIMEOUT_MS || 3000);
const DB_STATEMENT_TIMEOUT_MS = Number(process.env.DB_STATEMENT_TIMEOUT_MS || 8000);

// Số lần thử lại khi gặp deadlock/serialization conflict. Mỗi lần chờ
// ngắn và có jitter để hai transaction không đụng nhau lần nữa.
const TX_RETRY_MAX_ATTEMPTS = Math.max(1, Number(process.env.DEADLOCK_RETRY_MAX || 3));
const TX_RETRY_BASE_MS = Math.max(1, Number(process.env.DEADLOCK_RETRY_BASE_MS || 20));

// 40P01: deadlock_detected, 40001: serialization_failure,
// 55P03: lock_not_available (lock_timeout ngắn). Cả ba đều an toàn để thử lại
// vì transaction chưa commit. 57014 (statement_timeout) KHÔNG thử lại.
const RETRYABLE_TX_CODES = new Set(['40P01', '40001', '55P03']);


const UNLOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
`;

/**
 * @param {string} maSv
 * @param {(ctx:{locked:boolean}) => Promise<any>} fn
 * @returns {Promise<any>} kết quả của fn, hoặc { busy: true } nếu lock bị giữ.
 */
async function withStudentLock(maSv, fn, { ttlMs = LOCK_TTL_MS } = {}) {
    const c = getRedis();
    // Redis không sẵn sàng: vẫn chạy, DB unique index + advisory lock bảo vệ.
    if (!c || !maSv) return fn({ locked: false });

    const key = `lock:student:${maSv}`;
    const token = crypto.randomUUID();

    try {
        const ok = await withTimeout(
            c.set(key, token, { NX: true, PX: ttlMs }),
            CMD_TIMEOUT_MS,
            'studentLock',
        );
        if (!ok) return { busy: true };
    } catch {
        // Fail-open: thà chịu thêm tải DB còn hơn chặn sinh viên.
        return fn({ locked: false });
    }

    try {
        return await fn({ locked: true });
    } finally {
        try {
            await withTimeout(runScript(c, UNLOCK_LUA, [key], [token]), CMD_TIMEOUT_MS, 'studentUnlock');
        } catch {
            // Lock sẽ tự hết hạn theo TTL.
        }
    }
}

async function beginTransaction(client) {
    await client.query('BEGIN');
    // Chỉ áp dụng cho transaction hiện tại, không ảnh hưởng connection khác.
    await client.query(`SET LOCAL lock_timeout = '${DB_LOCK_TIMEOUT_MS}ms'`);
    await client.query(`SET LOCAL statement_timeout = '${DB_STATEMENT_TIMEOUT_MS}ms'`);
}

/**
 * Khóa transaction theo mã SV ở tầng PostgreSQL — lớp bảo vệ cuối khi
 * Redis không khả dụng hoặc có nhiều Gateway instance.
 * hashtextextended() ổn định giữa các process (khác với hash ngẫu nhiên
 * của JS), nên mọi service đều khóa cùng một khóa.
 */
async function lockStudentTx(client, maSv) {
    if (String(process.env.DB_ADVISORY_LOCK || 'true').toLowerCase() === 'false') return;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [maSv]);
}

function isOverloadError(err) {
    if (!err) return false;
    // 55P03: lock_not_available, 57014: query_canceled (statement_timeout),
    // 40001: serialization_failure, 40P01: deadlock_detected
    return ['55P03', '57014', '40001', '40P01'].includes(err.code);
}

function isRetryableConflict(err) {
    return Boolean(err && RETRYABLE_TX_CODES.has(err.code));
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Chạy lại một transaction khi PostgreSQL báo deadlock / serialization failure
 * / lock_timeout ngắn. fn phải tự mở connection, BEGIN, COMMIT/ROLLBACK và
 * release connection trong finally — nhờ vậy mỗi lần thử là một transaction mới.
 *
 * @param {(attempt:number) => Promise<any>} fn
 * @param {{maxAttempts?:number, onRetry?:(err:Error, attempt:number)=>void}} [options]
 */
async function withTransactionRetry(fn, options = {}) {
    const maxAttempts = Math.max(1, Number(options.maxAttempts || TX_RETRY_MAX_ATTEMPTS));
    let lastError;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            return await fn(attempt);
        } catch (err) {
            lastError = err;
            if (!isRetryableConflict(err) || attempt >= maxAttempts) break;

            // Exponential backoff nhẹ + jitter: tránh cả hai transaction
            // thử lại đúng cùng một thời điểm và đụng nhau lần nữa.
            const delay = TX_RETRY_BASE_MS * (2 ** (attempt - 1))
                + Math.floor(Math.random() * TX_RETRY_BASE_MS);
            if (typeof options.onRetry === 'function') {
                options.onRetry(err, attempt);
            }
            await sleep(delay);
        }
    }

    throw lastError;
}

module.exports = {
    withStudentLock,
    withTransactionRetry,
    beginTransaction,
    lockStudentTx,
    isOverloadError,
    isRetryableConflict,
};
