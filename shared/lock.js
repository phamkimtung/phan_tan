// shared/lock.js
// ------------------------------------------------------------------
// Khóa phân tán dùng chung cho Gateway và các Node.
//
// Đặc điểm:
//   - SET NX PX nguyên tử; mở khóa bằng Lua chỉ khi đúng token.
//   - Có thể CHỜ một khoảng ngắn (waitMs) thay vì trả lỗi ngay: rất hữu ích
//     khi cùng một tài khoản mở 2 tab và bấm thao tác gần như đồng thời.
//   - Redis không sẵn sàng -> fail-open (chạy tiếp), vì PostgreSQL vẫn là
//     chốt chặn cuối (unique index, conditional UPDATE, advisory lock).
// ------------------------------------------------------------------
const crypto = require('crypto');
const { getRedis, runScript, withTimeout } = require('./redis');

const CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);
const DEFAULT_TTL_MS = Number(process.env.STUDENT_LOCK_TTL_MS || 5000);
const DEFAULT_WAIT_MS = Number(process.env.STUDENT_LOCK_WAIT_MS || 750);
const RETRY_MS = Math.max(10, Number(process.env.LOCK_RETRY_MS || 40));

const UNLOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
`;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Thử lấy khóa. Trả về handle hoặc null nếu hết thời gian chờ.
 * Handle có `release()` idempotent; khi Redis lỗi, handle là "degraded"
 * (không khóa thật) để caller vẫn chạy tiếp.
 *
 * @param {string} key
 * @param {{ttlMs?:number, waitMs?:number}} [options]
 * @returns {Promise<{key:string, token:string|null, degraded:boolean, release:()=>Promise<void>}|null>}
 */
async function acquireLock(key, options = {}) {
    const client = getRedis();
    if (!client) {
        return {
            key,
            token: null,
            degraded: true,
            release: async () => {},
        };
    }

    const ttlMs = Math.max(100, Number(options.ttlMs || DEFAULT_TTL_MS));
    const waitMs = Math.max(0, Number(options.waitMs ?? DEFAULT_WAIT_MS));
    const deadline = Date.now() + waitMs;
    const token = crypto.randomUUID();

    for (;;) {
        let acquired;
        try {
            acquired = await withTimeout(
                client.set(key, token, { NX: true, PX: ttlMs }),
                CMD_TIMEOUT_MS,
                'acquireLock',
            );
        } catch {
            // Fail-open: không để Redis chết làm tê liệt đăng ký.
            return {
                key,
                token: null,
                degraded: true,
                release: async () => {},
            };
        }

        if (acquired) {
            return {
                key,
                token,
                degraded: false,
                release: async () => {
                    try {
                        await withTimeout(
                            runScript(client, UNLOCK_LUA, [key], [token]),
                            CMD_TIMEOUT_MS,
                            'releaseLock',
                        );
                    } catch {
                        // Khóa sẽ tự hết hạn theo TTL.
                    }
                },
            };
        }

        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;
        await sleep(Math.min(RETRY_MS, remaining));
    }
}

/**
 * Chạy fn trong khóa. Nếu không lấy được khóa sau waitMs:
 * trả về { busy: true } (caller quyết định HTTP status).
 *
 * @param {string} key
 * @param {(ctx:{locked:boolean}) => Promise<any>} fn
 * @param {{ttlMs?:number, waitMs?:number}} [options]
 */
async function withLock(key, fn, options = {}) {
    const handle = await acquireLock(key, options);
    if (!handle) return { busy: true };
    try {
        return await fn({ locked: !handle.degraded });
    } finally {
        await handle.release();
    }
}

module.exports = {
    acquireLock,
    withLock,
};
