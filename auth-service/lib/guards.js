// auth-service/lib/guards.js
// ------------------------------------------------------------------
// Bảo vệ Gateway khi hàng nghìn request dồn vào cùng lúc:
//   - rateLimit: giới hạn số thao tác / sinh viên (Redis INCR + EXPIRE,
//     nguyên tử, dùng chung giữa nhiều Gateway instance).
//   - admission: chặn bớt request khi số request đang xử lý vượt ngưỡng,
//     trả 503 ngay thay vì để tất cả cùng chờ Neon.
// ------------------------------------------------------------------
const { getRedis, runScript, withTimeout } = require('../../shared/redis');

const CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);

// Trả về số lần đã dùng trong cửa sổ hiện tại.
const INCR_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return current
`;

async function consume(key, limit, windowSec) {
    const c = getRedis();
    if (!c) return { allowed: true, degraded: true };
    try {
        const used = await runScript(
            c,
            INCR_WINDOW_LUA,
            [`ratelimit:${key}`],
            [windowSec],
            CMD_TIMEOUT_MS,
        );
        return { allowed: used <= limit, used, remaining: Math.max(0, limit - used) };
    } catch {
        // Redis lỗi: fail-open, DB vẫn được bảo vệ bởi admission + constraints.
        return { allowed: true, degraded: true };
    }
}

/**
 * Middleware giới hạn tần suất theo sinh viên (hoặc IP nếu chưa đăng nhập).
 */
function rateLimit({ scope, limit, windowSec, keyFn }) {
    const max = Math.max(1, Number(limit) || 5);
    const win = Math.max(1, Number(windowSec) || 10);
    return async (req, res, next) => {
        let id;
        try {
            id = keyFn ? keyFn(req) : (req.session?.user?.ma_sv || req.ip);
        } catch {
            id = req.ip;
        }
        if (!id) return next();

        const result = await consume(`${scope}:${id}`, max, win);
        if (!result.allowed) {
            res.set('Retry-After', String(win));
            return res.status(429).json({
                error: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau vài giây.',
                code: 'RATE_LIMITED',
            });
        }
        next();
    };
}

/**
 * Giới hạn số request đang xử lý đồng thời trong process Gateway.
 * Khi vượt ngưỡng, trả 503 ngay lập tức (load shedding).
 */
function createAdmission({ maxConcurrent }) {
    const max = Math.max(1, Number(maxConcurrent) || 200);
    let active = 0;

    return function admission(req, res, next) {
        if (active >= max) {
            res.set('Retry-After', '1');
            return res.status(503).json({
                error: 'Hệ thống đang quá tải, vui lòng thử lại sau vài giây.',
                code: 'OVERLOADED',
            });
        }

        active += 1;
        let finished = false;
        const done = () => {
            if (finished) return;
            finished = true;
            active = Math.max(0, active - 1);
        };
        res.on('finish', done);
        res.on('close', done);
        next();
    };
}

module.exports = {
    rateLimit,
    createAdmission,
    consume,
};
