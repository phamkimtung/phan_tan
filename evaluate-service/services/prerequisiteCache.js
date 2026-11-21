// evaluate-service/services/prerequisiteCache.js
// ------------------------------------------------------------------
// Cache read-model cho bước kiểm tra điều kiện tiên quyết.
//
// Vì sao cần:
//   Trong mùa đăng ký, mỗi lần UI tải trang / đăng ký / xác nhận đều hỏi
//   "sinh viên này đã đạt môn X chưa?". Nếu lần nào cũng query Shared DB
//   (`dieu_kien_tien_quyet` + `ket_qua_hoc_tap`) thì hàng nghìn sinh viên
//   tạo ra hàng trăm nghìn query, làm cạn pool và sập cả hệ thống.
//
// Cách làm:
//   - `catalog` (quy tắc tiên quyết + tên môn) ít đổi -> cache TTL dài
//     (mặc định 300 giây). Mỗi process chỉ đọc Shared DB một lần / TTL.
//   - `grades:<ma_sv>` (điểm đã đạt của một sinh viên) -> cache TTL ngắn
//     (mặc định 60 giây). Nhờ vậy mọi lần check của cùng một sinh viên
//     trong TTL chỉ tốn 0 query.
//   - L1 = RAM trong process (nhanh, không tốn mạng).
//     L2 = Redis (dùng chung giữa nhiều instance Evaluate, có TTL).
//   - Single-flight: nhiều request cùng miss một key chỉ chạy 1 query DB.
//   - `saveGrade` gọi `invalidateStudent()` để điểm mới có hiệu lực ngay.
//   - Shared DB lỗi: dùng bản cache cũ trong `PREREQ_CACHE_STALE_IF_ERROR_SEC`
//     để mùa đăng ký không bị sập hoàn toàn; hết hạn đó vẫn fail-closed.
//
// Redis lỗi không ảnh hưởng logic: tự fallback RAM -> DB.
// ------------------------------------------------------------------
const { getRedis, withTimeout } = require('../../shared/redis');

const CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);

function seconds(value, fallback, min = 0) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, parsed);
}

const ENABLED = !/^(false|0|off|no)$/i.test(
    String(process.env.PREREQ_CACHE_ENABLED || 'true'),
);
const CATALOG_TTL_MS = seconds(process.env.PREREQ_CATALOG_TTL_SEC, 300, 1) * 1000;
const STUDENT_TTL_MS = seconds(process.env.PREREQ_STUDENT_TTL_SEC, 60, 1) * 1000;
const STALE_IF_ERROR_MS = seconds(process.env.PREREQ_CACHE_STALE_IF_ERROR_SEC, 300, 0) * 1000;
const MAX_ENTRIES = Math.max(100, Number(process.env.PREREQ_CACHE_MAX_ENTRIES || 20000));
const KEY_PREFIX = process.env.PREREQ_CACHE_PREFIX || 'prereq:v1';
// Bulkhead cho lúc cache lạnh: dù hàng nghìn request cùng miss, chỉ N query
// Shared DB chạy đồng thời; phần còn lại xếp hàng ngắn thay vì đè sập pool.
const LOAD_CONCURRENCY = Math.max(
    1,
    Number(process.env.PREREQ_CACHE_LOAD_CONCURRENCY || 10),
);

// key -> { value, savedAt, ttlMs }
const l1 = new Map();
// key -> Promise (chống thundering herd trong process)
const inflight = new Map();
// key -> số lần invalidate; load bắt đầu trước invalidate sẽ không ghi cache.
const generations = new Map();

const stats = {
    enabled: ENABLED,
    l1Hits: 0,
    l2Hits: 0,
    misses: 0,
    loads: 0,
    coalesced: 0,
    staleServed: 0,
    errors: 0,
    invalidations: 0,
    l1Entries: 0,
    activeLoads: 0,
    queuedLoads: 0,
};

let activeLoads = 0;
const loadQueue = [];

function drainLoadQueue() {
    while (activeLoads < LOAD_CONCURRENCY && loadQueue.length > 0) {
        const job = loadQueue.shift();
        activeLoads += 1;
        stats.activeLoads = activeLoads;
        stats.queuedLoads = loadQueue.length;
        Promise.resolve()
            .then(job.run)
            .then(job.resolve, job.reject)
            .finally(() => {
                activeLoads = Math.max(0, activeLoads - 1);
                stats.activeLoads = activeLoads;
                drainLoadQueue();
            });
    }
}

function withLoadSlot(run) {
    if (activeLoads < LOAD_CONCURRENCY) {
        activeLoads += 1;
        stats.activeLoads = activeLoads;
        return Promise.resolve()
            .then(run)
            .finally(() => {
                activeLoads = Math.max(0, activeLoads - 1);
                stats.activeLoads = activeLoads;
                drainLoadQueue();
            });
    }

    return new Promise((resolve, reject) => {
        loadQueue.push({ run, resolve, reject });
        stats.queuedLoads = loadQueue.length;
    });
}

function catalogKey() {
    return `${KEY_PREFIX}:catalog`;
}

function studentKey(maSv) {
    return `${KEY_PREFIX}:grades:${encodeURIComponent(maSv)}`;
}

function isFresh(entry, now) {
    return entry && now - entry.savedAt <= entry.ttlMs;
}

function canServeStale(entry, now) {
    if (!entry || STALE_IF_ERROR_MS <= 0) return false;
    return now - entry.savedAt <= entry.ttlMs + STALE_IF_ERROR_MS;
}

function l1Set(key, value, ttlMs, savedAt) {
    if (l1.has(key)) l1.delete(key);
    l1.set(key, { value, savedAt, ttlMs });

    // Map giữ thứ tự chèn -> xóa phần tử cũ nhất khi vượt trần.
    while (l1.size > MAX_ENTRIES) {
        const oldest = l1.keys().next().value;
        if (oldest === undefined) break;
        l1.delete(oldest);
    }
    stats.l1Entries = l1.size;
}

function l1Get(key) {
    const entry = l1.get(key);
    if (!entry) return null;
    // LRU nhẹ: đưa key vừa dùng xuống cuối.
    l1.delete(key);
    l1.set(key, entry);
    return entry;
}

async function l2Get(key) {
    const client = getRedis();
    if (!client) return null;
    try {
        const raw = await withTimeout(
            client.get(key),
            CMD_TIMEOUT_MS,
            'prereqCacheGet',
        );
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.savedAt !== 'number') return null;
        return parsed;
    } catch {
        return null;
    }
}

async function l2Set(key, value, ttlMs, savedAt) {
    const client = getRedis();
    if (!client) return;
    try {
        // Giữ thêm một khoảng để có thể phục vụ stale-if-error.
        const ttlSec = Math.max(1, Math.ceil((ttlMs + STALE_IF_ERROR_MS) / 1000));
        await withTimeout(
            client.set(key, JSON.stringify({ value, savedAt }), { EX: ttlSec }),
            CMD_TIMEOUT_MS,
            'prereqCacheSet',
        );
    } catch {
        // Cache là best-effort.
    }
}

async function l2Del(key) {
    const client = getRedis();
    if (!client) return;
    try {
        await withTimeout(client.del(key), CMD_TIMEOUT_MS, 'prereqCacheDel');
    } catch {
        // TTL sẽ tự dọn.
    }
}

async function getOrLoad({ key, ttlMs, loader }) {
    if (!ENABLED) {
        stats.loads += 1;
        return loader();
    }

    const now = Date.now();
    const local = l1Get(key);
    if (isFresh(local, now)) {
        stats.l1Hits += 1;
        return local.value;
    }

    if (inflight.has(key)) {
        stats.coalesced += 1;
        return inflight.get(key);
    }

    const pending = (async () => {
        let stale = canServeStale(local, Date.now()) ? local : null;

        // L1 cũ/miss -> thử L2 trước khi chạm Shared DB.
        const remote = await l2Get(key);
        const remoteNow = Date.now();
        if (remote && typeof remote.value !== 'undefined') {
            const remoteEntry = {
                value: remote.value,
                savedAt: remote.savedAt,
                ttlMs,
            };
            if (isFresh(remoteEntry, remoteNow)) {
                l1Set(key, remoteEntry.value, ttlMs, remoteEntry.savedAt);
                stats.l2Hits += 1;
                return remoteEntry.value;
            }
            if (canServeStale(remoteEntry, remoteNow)
                && (!stale || remoteEntry.savedAt > stale.savedAt)) {
                stale = remoteEntry;
                l1Set(key, remoteEntry.value, ttlMs, remoteEntry.savedAt);
            }
        }

        const generation = generations.get(key) || 0;
        stats.misses += 1;
        stats.loads += 1;
        try {
            const value = await withLoadSlot(() => loader());
            const savedAt = Date.now();
            // Có invalidate xen giữa lúc query -> không ghi bản cũ vào cache.
            if ((generations.get(key) || 0) === generation) {
                l1Set(key, value, ttlMs, savedAt);
                await l2Set(key, value, ttlMs, savedAt);
            }
            return value;
        } catch (err) {
            stats.errors += 1;
            if (stale) {
                stats.staleServed += 1;
                console.warn(
                    '[prerequisiteCache] Shared DB lỗi, dùng cache cũ cho',
                    key,
                    `(${err.message})`,
                );
                return stale.value;
            }
            throw err;
        }
    })().finally(() => {
        inflight.delete(key);
    });

    inflight.set(key, pending);
    return pending;
}

function groupBySubject(rows) {
    const bySubject = Object.create(null);
    for (const row of rows) {
        if (!row || !row.ma_mon) continue;
        if (!bySubject[row.ma_mon]) bySubject[row.ma_mon] = [];
        bySubject[row.ma_mon].push(row);
    }
    return bySubject;
}

async function loadCatalog(sharedPool) {
    const result = await sharedPool.query(`
        SELECT
            dk.ma_mon,
            dk.ma_mon_tien_quyet,
            dk.loai,
            dk.diem_toi_thieu,
            mh.ten_mon
        FROM dieu_kien_tien_quyet dk
        LEFT JOIN danh_muc_mon_hoc mh ON mh.ma_mon = dk.ma_mon_tien_quyet
        ORDER BY dk.ma_mon, dk.ma_mon_tien_quyet
    `);
    return {
        rows: result.rows,
        bySubject: groupBySubject(result.rows),
    };
}

/**
 * Toàn bộ quy tắc tiên quyết, gom theo môn đang xét.
 * Shape: { rows: [...], bySubject: { [ma_mon]: [requirement...] } }
 */
async function getCatalog(sharedPool, { cache = true } = {}) {
    if (!cache || !ENABLED) return loadCatalog(sharedPool);
    return getOrLoad({
        key: catalogKey(),
        ttlMs: CATALOG_TTL_MS,
        loader: () => loadCatalog(sharedPool),
    });
}

async function loadStudentGrades(sharedPool, maSv) {
    const result = await sharedPool.query(`
        SELECT
            ma_mon,
            MAX(diem_so) FILTER (WHERE trang_thai = 'DAT') AS diem_so,
            MAX(diem_so) AS diem_cao_nhat,
            CASE WHEN BOOL_OR(trang_thai = 'DAT') THEN 'DAT'::varchar END AS trang_thai
        FROM ket_qua_hoc_tap
        WHERE ma_sv = $1
        GROUP BY ma_mon
    `, [maSv]);

    const bySubject = Object.create(null);
    for (const row of result.rows) {
        if (row && row.ma_mon) bySubject[row.ma_mon] = row;
    }
    return bySubject;
}

/**
 * Điểm cao nhất / trạng thái đạt của từng môn mà sinh viên đã học.
 * Shape: { [ma_mon]: { diem_so, diem_cao_nhat, trang_thai } }
 */
async function getStudentGrades(sharedPool, maSv, { cache = true } = {}) {
    if (!cache || !ENABLED) return loadStudentGrades(sharedPool, maSv);
    return getOrLoad({
        key: studentKey(maSv),
        ttlMs: STUDENT_TTL_MS,
        loader: () => loadStudentGrades(sharedPool, maSv),
    });
}

/**
 * Xóa cache điểm của một sinh viên (gọi sau khi lưu điểm).
 * Các instance khác sẽ thấy điểm mới ngay ở L2; L1 của chúng tự hết hạn
 * theo PREREQ_STUDENT_TTL_SEC.
 */
async function invalidateStudent(maSv) {
    if (!maSv) return;
    const key = studentKey(maSv);
    generations.set(key, (generations.get(key) || 0) + 1);
    l1.delete(key);
    // Request mới sau khi chấm điểm không được dính promise load cũ.
    inflight.delete(key);
    stats.l1Entries = l1.size;
    stats.invalidations += 1;
    await l2Del(key);
}

async function invalidateAll() {
    const keys = new Set([catalogKey(), ...l1.keys()]);
    for (const key of keys) {
        generations.set(key, (generations.get(key) || 0) + 1);
    }
    l1.clear();
    inflight.clear();
    stats.l1Entries = 0;
    stats.invalidations += 1;
    await Promise.all([...keys].map(l2Del));
}

function snapshot() {
    return {
        ...stats,
        l1Entries: l1.size,
        inflight: inflight.size,
        catalogTtlSec: Math.round(CATALOG_TTL_MS / 1000),
        studentTtlSec: Math.round(STUDENT_TTL_MS / 1000),
        staleIfErrorSec: Math.round(STALE_IF_ERROR_MS / 1000),
        maxEntries: MAX_ENTRIES,
        loadConcurrency: LOAD_CONCURRENCY,
    };
}

// Dùng cho test: xóa trạng thái trong process, không đụng Redis.
function reset() {
    l1.clear();
    inflight.clear();
    generations.clear();
    stats.l1Hits = 0;
    stats.l2Hits = 0;
    stats.misses = 0;
    stats.loads = 0;
    stats.coalesced = 0;
    stats.staleServed = 0;
    stats.errors = 0;
    stats.invalidations = 0;
    stats.l1Entries = 0;
    stats.activeLoads = activeLoads;
    stats.queuedLoads = loadQueue.length;
}

/**
 * Nạp sẵn catalog lúc khởi động để request đầu tiên không phải chờ.
 * Không throw: DB chưa sẵn sàng thì lần check đầu sẽ tự nạp.
 */
async function preload(sharedPool) {
    if (!ENABLED || !sharedPool) return null;
    try {
        const catalog = await getCatalog(sharedPool);
        console.info(
            `[prerequisiteCache] Đã nạp ${catalog.rows.length} quy tắc tiên quyết.`,
        );
        return catalog;
    } catch (err) {
        console.warn('[prerequisiteCache] Nạp catalog thất bại:', err.message);
        return null;
    }
}

module.exports = {
    getCatalog,
    getStudentGrades,
    invalidateStudent,
    invalidateAll,
    preload,
    snapshot,
    reset,
    keys: {
        catalogKey,
        studentKey,
    },
    config: {
        enabled: ENABLED,
        catalogTtlMs: CATALOG_TTL_MS,
        studentTtlMs: STUDENT_TTL_MS,
        staleIfErrorMs: STALE_IF_ERROR_MS,
        maxEntries: MAX_ENTRIES,
    },
};
