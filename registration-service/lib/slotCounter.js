// registration-service/lib/slotCounter.js
// ------------------------------------------------------------------
// Bộ đếm slot nguyên tử trên Redis.
//
// Mục đích: hàng nghìn sinh viên cùng bấm "đăng ký" slot cuối cùng thì
// chỉ ~1 request được đi tiếp vào Neon. Tất cả request còn lại bị chặn
// ngay tại Redis (một lệnh ~1ms) thay vì mở transaction và giành row lock
// trên PostgreSQL.
//
// An toàn: Redis chỉ cấp "vé vào cửa". Câu UPDATE có điều kiện trong
// PostgreSQL vẫn là chốt chặn cuối, nên không thể bán quá slot kể cả khi
// bộ đếm Redis bị lệch.
// ------------------------------------------------------------------
const { getRedis, runScript, withTimeout } = require('../../shared/redis');

const CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);
const AVAIL_TTL_SEC = Number(process.env.SLOT_COUNTER_TTL_SEC || 21600); // 6 giờ

// Trả về:
//   1 = đã giữ được 1 slot (đã trừ bộ đếm)
//   2 = sinh viên đã giữ slot này rồi (không trừ thêm)
//   0 = hết chỗ
//  -1 = chưa có bộ đếm và không có giá trị khởi tạo
const RESERVE_LUA = `
local availKey = KEYS[1]
local holdersKey = KEYS[2]
local maSv = ARGV[1]
local initAvail = ARGV[2]
local ttl = tonumber(ARGV[3])

-- Nếu sinh viên đã nằm trong danh sách giữ chỗ thì không trừ lần nữa.
local added = redis.call('SADD', holdersKey, maSv)
if added == 0 then
    return 2
end

local avail = redis.call('GET', availKey)
if not avail then
    if initAvail == '' then
        redis.call('SREM', holdersKey, maSv)
        return -1
    end
    redis.call('SET', availKey, initAvail, 'EX', ttl)
    avail = initAvail
end

avail = tonumber(avail)
if avail == nil or avail <= 0 then
    redis.call('SREM', holdersKey, maSv)
    return 0
end

redis.call('DECR', availKey)
redis.call('EXPIRE', holdersKey, ttl)
return 1
`;

// Trả về 1 nếu có hoàn slot, 0 nếu sinh viên không giữ slot (tránh cộng đôi).
const RELEASE_LUA = `
local holdersKey = KEYS[2]
local removed = redis.call('SREM', holdersKey, ARGV[1])
if removed == 1 then
    local avail = redis.call('GET', KEYS[1])
    if avail then
        redis.call('INCR', KEYS[1])
    end
end
return removed
`;

function availKey(maLop) {
    return `slot:avail:${maLop}`;
}
function holdersKey(maLop) {
    return `slot:holders:${maLop}`;
}

/**
 * Thử giữ 1 slot.
 * @param {string} maLop
 * @param {string} maSv
 * @param {number|null} dbAvail si_so_con_lai đọc từ DB, dùng để khởi tạo bộ đếm.
 * @returns {Promise<{decision:'reserved'|'already'|'full'|'unknown', degraded?:boolean}>}
 */
async function tryReserve(maLop, maSv, dbAvail = null) {
    const c = getRedis();
    if (!c) return { decision: 'unknown', degraded: true };

    const hasInit = dbAvail !== null && dbAvail !== undefined && Number.isFinite(Number(dbAvail));
    const init = hasInit ? Number(dbAvail) : '';
    try {
        const result = await runScript(
            c,
            RESERVE_LUA,
            [availKey(maLop), holdersKey(maLop)],
            [maSv, init, AVAIL_TTL_SEC],
            CMD_TIMEOUT_MS,
        );
        if (result === 1) return { decision: 'reserved' };
        if (result === 2) return { decision: 'already' };
        if (result === 0) return { decision: 'full' };
        return { decision: 'unknown' };
    } catch (err) {
        return { decision: 'unknown', degraded: true, error: err.message };
    }
}

/**
 * Hoàn slot khi transaction DB thất bại hoặc khi sinh viên hủy.
 * Chỉ cộng lại nếu sinh viên thực sự đang nằm trong danh sách giữ chỗ.
 */
async function release(maLop, maSv) {
    const c = getRedis();
    if (!c) return { released: false, degraded: true };
    try {
        const result = await runScript(
            c,
            RELEASE_LUA,
            [availKey(maLop), holdersKey(maLop)],
            [maSv],
            CMD_TIMEOUT_MS,
        );
        return { released: result === 1 };
    } catch (err) {
        return { released: false, degraded: true, error: err.message };
    }
}

/**
 * Đọc nhanh số slot còn lại từ Redis mà không cần DB.
 * null = chưa có bộ đếm (caller cần đọc DB).
 */
async function peek(maLop) {
    const c = getRedis();
    if (!c) return null;
    try {
        const raw = await withTimeout(c.get(availKey(maLop)), CMD_TIMEOUT_MS, 'slotPeek');
        if (raw === null || raw === undefined) return null;
        const n = Number(raw);
        return Number.isFinite(n) ? n : null;
    } catch {
        return null;
    }
}

/**
 * Ghi đè bộ đếm theo giá trị DB (dùng cho job đối soát/khởi tạo).
 * Đây là thao tác "best effort": lỗi Redis chỉ log, không ảnh hưởng DB.
 */
async function setAvailBatch(rows) {
    const c = getRedis();
    if (!c || !rows || rows.length === 0) return 0;
    try {
        const pipeline = c.multi();
        for (const row of rows) {
            if (!row || !row.ma_lop) continue;
            pipeline.set(availKey(row.ma_lop), String(Number(row.si_so_con_lai) || 0), {
                EX: AVAIL_TTL_SEC,
            });
        }
        const replies = await withTimeout(pipeline.exec(), CMD_TIMEOUT_MS + 400, 'slotReconcile');
        return Array.isArray(replies) ? replies.length : 0;
    } catch (err) {
        return 0;
    }
}

module.exports = {
    tryReserve,
    release,
    peek,
    setAvailBatch,
    availKey,
    holdersKey,
};
