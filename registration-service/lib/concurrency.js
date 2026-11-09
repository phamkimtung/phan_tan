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

module.exports = {
    withStudentLock,
    beginTransaction,
    lockStudentTx,
    isOverloadError,
};
