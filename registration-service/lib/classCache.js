// registration-service/lib/classCache.js
// ------------------------------------------------------------------
// Cache Redis cho các truy vấn đọc nặng (danh sách lớp, lớp của SV).
//
// - TTL ngắn (mặc định 2s) để sĩ số hiển thị không quá cũ.
// - Có "single flight" trong từng process: khi cache miss, chỉ 1 truy vấn
//   DB được chạy, các request trùng key chờ chung kết quả (chống
//   thundering herd khi hàng nghìn request cùng làm mới cache).
// - Redis lỗi -> tự động đọc DB.
// ------------------------------------------------------------------
const { getRedis, withTimeout } = require('../../shared/redis');

const CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);
const DEFAULT_TTL_SEC = Math.max(1, Number(process.env.READ_CACHE_TTL_SEC || 2));

const inflight = new Map();

async function readCache(key) {
    const c = getRedis();
    if (!c) return null;
    try {
        const raw = await withTimeout(c.get(key), CMD_TIMEOUT_MS, 'cacheGet');
        if (raw === null || raw === undefined) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

async function writeCache(key, value, ttlSec) {
    const c = getRedis();
    if (!c) return;
    try {
        const ttl = Math.max(1, Math.ceil(ttlSec));
        await withTimeout(c.set(key, JSON.stringify(value), { EX: ttl }), CMD_TIMEOUT_MS, 'cacheSet');
    } catch {
        // Cache là best-effort.
    }
}

/**
 * Lấy từ cache, nếu miss thì gọi loader() rồi lưu lại.
 */
async function getOrLoad(key, ttlSec, loader) {
    const cached = await readCache(key);
    if (cached !== null && cached !== undefined) return cached;

    if (inflight.has(key)) return inflight.get(key);

    const pending = (async () => {
        const value = await loader();
        if (value !== null && value !== undefined) {
            await writeCache(key, value, ttlSec);
        }
        return value;
    })().finally(() => {
        inflight.delete(key);
    });

    inflight.set(key, pending);
    return pending;
}

async function invalidate(...keys) {
    const c = getRedis();
    if (!c) return;
    const flat = keys.flat().filter(Boolean);
    if (flat.length === 0) return;
    try {
        await withTimeout(c.del(flat), CMD_TIMEOUT_MS, 'cacheDel');
    } catch {
        // Bỏ qua: TTL ngắn sẽ tự làm mới.
    }
}

function classesKey(nodeName) {
    return `cache:classes:${nodeName}`;
}
function myClassesKey(nodeName, maSv) {
    return `cache:my:${nodeName}:${maSv}`;
}
function classKey(nodeName, maLop) {
    return `cache:class:${nodeName}:${maLop}`;
}

module.exports = {
    getOrLoad,
    invalidate,
    classesKey,
    myClassesKey,
    classKey,
    DEFAULT_TTL_SEC,
};
