// auth-service/server.js — Auth Service & API Gateway & Aggregator
const path = require('path');
const { randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '../.env') });

if (!process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = 'phan_tan_default_session_secret_2026';
}

// Cách đồng bộ Shared DB:
// - kafka (mặc định khi có KAFKA_BOOTSTRAP_SERVERS): Gateway KHÔNG ghi trực tiếp;
//   Sync Service tiêu thụ event từ Kafka để cập nhật Shared DB (eventual consistency).
// - sync: Gateway ghi trực tiếp như hành vi cũ.
// - dual: ghi trực tiếp + vẫn phát event qua Kafka (thời gian chuyển đổi).
const KAFKA_CONFIGURED = Boolean(process.env.KAFKA_BOOTSTRAP_SERVERS);
const SHARED_SYNC_MODE = String(
    process.env.SHARED_SYNC_MODE || (KAFKA_CONFIGURED ? 'kafka' : 'sync')
).toLowerCase();
const DIRECT_SHARED_SYNC = SHARED_SYNC_MODE === 'sync' || SHARED_SYNC_MODE === 'dual';

const express = require('express');
const session = require('express-session');
const { pools } = require('./config/db');
const { initRedis, closeRedis, redisInfo, getRedis, withTimeout } = require('../shared/redis');
const { rateLimit, createAdmission } = require('./lib/guards');
const { acquireLock } = require('../shared/lock');
const { createNodeClient } = require('./lib/nodeClient');
const { verifyToken, userFromPayload } = require('./lib/sessionToken');
const {
    QUEUE_ENABLED,
    enqueueRegistrationRequest,
    getRegistrationRequest,
    isQueueableWriteError,
} = require('./lib/registrationQueue');
const {
    installProcessGuards,
    installHttpSafety,
    createErrorHandler,
} = require('../shared/runtime');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');

const app = express();

// ==================== MIDDLEWARES ====================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/api', (req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
        console.info(
            `[auth-service] ${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - startedAt}ms`
        );
    });
    next();
});

const publicPath = path.join(__dirname, '../frontend');
app.use(express.static(publicPath));

app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, maxAge: 24 * 60 * 60 * 1000 },
}));

// ==================== ĐỊNH DANH THEO TAB ====================
// Cookie session là duy nhất cho cả trình duyệt, nên 2 tab đăng nhập 2 tài
// khoản khác nhau sẽ ghi đè nhau. Client mới lưu token riêng trong
// sessionStorage của từng tab và gửi qua `Authorization: Bearer`.
//
// Quy tắc:
//   - CÓ header Authorization  -> chỉ tin token. Token sai/hết hạn thì trả
//     401, KHÔNG fallback cookie (tránh nhầm sang tài khoản của tab khác).
//   - KHÔNG có header         -> fallback cookie session (tương thích ngược).
function resolveAuth(req, res, next) {
    const header = req.headers.authorization;

    if (!header) {
        req.authUser = req.session?.user || null;
        req.authSource = req.authUser ? 'session' : 'none';
        return next();
    }

    const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
    if (!match) {
        req.authUser = null;
        req.authError = 'AUTH_TOKEN_INVALID';
        return next();
    }

    const payload = verifyToken(match[1].trim());
    if (!payload) {
        req.authUser = null;
        req.authError = 'AUTH_TOKEN_INVALID';
        return next();
    }

    req.authUser = userFromPayload(payload);
    req.authSource = 'token';
    return next();
}

app.use(resolveAuth);

// ==================== ĐIỀU HƯỚNG GỐC ====================
// Server không đọc được sessionStorage của tab, nên không thể biết tab nào
// đang đăng nhập ai. Luôn đưa về trang đăng nhập; dashboard.html tự kiểm tra
// token của chính tab đó qua /api/me.
app.get('/', (req, res) => {
    res.redirect('/login.html');
});

// ==================== ROUTE AUTH / USER ====================
app.use('/api', authRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', userRoutes);
app.use('/api/users', userRoutes);

// ==================== CẤU HÌNH NODE (có thể nhiều endpoint/ngành) ====================
// Mỗi khoa có thể có 1 hoặc nhiều endpoint theo thứ tự ưu tiên:
//   NODE_CNTT_URLS_INTERNAL=http://primary:3001,http://standby:3011
// nodeClient sẽ thử lần lượt; endpoint đầu thành công thì dừng, không gọi tiếp.
// Giữ lại *_URL_INTERNAL để tương thích cấu hình cũ.
const parseNodeUrls = (value, fallback) => String(value || fallback)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);

const NODE_CONFIG = {
    CNTT: parseNodeUrls(process.env.NODE_CNTT_URLS_INTERNAL || process.env.NODE_CNTT_URL_INTERNAL, 'http://localhost:3001'),
    KT: parseNodeUrls(process.env.NODE_KT_URLS_INTERNAL || process.env.NODE_KT_URL_INTERNAL, 'http://localhost:3002'),
    CK: parseNodeUrls(process.env.NODE_CK_URLS_INTERNAL || process.env.NODE_CK_URL_INTERNAL, 'http://localhost:3003'),
};
const primaryNodeUrl = node => (
    Array.isArray(NODE_CONFIG[node]) ? NODE_CONFIG[node][0] : NODE_CONFIG[node]
);
const EVALUATE_SERVICE_URL = process.env.EVALUATE_SERVICE_URL || 'http://localhost:3004';

// Đường dẫn mà registration-service mount router.
// Nếu node của bạn mount ở path khác (vd '/internal'), đổi đúng 1 chỗ này.
const REG_PATH = '/api/registration';

// ==================== GỌI SERVICE NỘI BỘ AN TOÀN ====================
// Mọi lời gọi sang Node khoa / Evaluate Service đều có timeout + circuit
// breaker (xem auth-service/lib/nodeClient.js). Một node sập hoặc treo sẽ
// fail-fast thay vì giữ request của Gateway vô hạn.
const nodeClient = createNodeClient({
    nodes: NODE_CONFIG,
    evaluateUrl: EVALUATE_SERVICE_URL,
});
const fetchNode = nodeClient.callNode;
const fetchEvaluate = nodeClient.callEvaluate;

// Báo cho client biết dữ liệu trả về bị thiếu do có node không phản hồi.
function setDegradedHeader(res, failures) {
    if (!failures || failures.length === 0) return;
    res.set('X-Degraded-Nodes', failures.map(f => f.node).join(','));
    res.set('Warning', '199 gateway "Mot so node khong phan hoi; du lieu co the chua day du"');
}

function makeError(status, code, message, extra = {}) {
    const err = new Error(message);
    err.status = status;
    err.code = code;
    Object.assign(err, extra);
    return err;
}

// Chuẩn hoá response: node có thể trả [...] hoặc { data: [...] }
function normalizeArray(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.data)) return payload.data;
    return [];
}

// Cache đọc catalog Shared DB (đợt đăng ký, môn học) trong Redis.
// Redis lỗi -> đọc thẳng DB; dữ liệu chỉ để hiển thị/lọc nên TTL ngắn là đủ.
async function cachedSharedRead(key, ttlSec, loader) {
    const redis = getRedis();
    if (redis) {
        try {
            const raw = await withTimeout(redis.get(key), 500, 'sharedReadCache');
            if (raw !== null && raw !== undefined) return JSON.parse(raw);
        } catch {
            // Bỏ qua cache, đọc DB.
        }
    }

    const value = await loader();

    if (redis && value !== undefined) {
        try {
            await withTimeout(
                redis.set(key, JSON.stringify(value), { EX: ttlSec }),
                500,
                'sharedReadCacheSet',
            );
        } catch {
            // Cache best-effort.
        }
    }
    return value;
}

async function loadRegistrationPeriods() {
    return cachedSharedRead('catalog:periods', PERIOD_CACHE_TTL_SEC, async () => {
        const result = await pools.shared.query(`
            SELECT id, hoc_ky, nam_hoc, thoi_gian_bat_dau, thoi_gian_ket_thuc, trang_thai, ghi_chu
            FROM dot_dang_ky
            ORDER BY id DESC
        `);
        return result.rows;
    });
}

// Ưu tiên đợt đang mở; nếu không có thì đợt mới nhất (id lớn nhất).
function pickActivePeriod(periods) {
    return periods.find(period => period.trang_thai === 'DANG_MO')
        || periods[0]
        || null;
}

// ==================== CHỐNG QUÁ TẢI ====================
const REGISTER_RATE_LIMIT = Number(process.env.REGISTER_RATE_LIMIT || 5);
const REGISTER_RATE_WINDOW_SEC = Number(process.env.REGISTER_RATE_WINDOW_SEC || 10);
const WRITE_RATE_LIMIT = Number(process.env.WRITE_RATE_LIMIT || 10);
const REGISTER_MAX_INFLIGHT = Number(process.env.REGISTER_MAX_INFLIGHT || 200);
const CLASS_META_TTL_SEC = Math.max(5, Number(process.env.CLASS_META_TTL_SEC || 30));
// Catalog Shared DB ít đổi (đợt đăng ký, danh mục môn). Cache ngắn ở Redis
// để mỗi lần UI tải trang không phải query Shared DB.
const PERIOD_CACHE_TTL_SEC = Math.max(5, Number(process.env.PERIOD_CACHE_TTL_SEC || 30));
const COURSES_CACHE_TTL_SEC = Math.max(5, Number(process.env.COURSES_CACHE_TTL_SEC || 60));
// Chế độ sync/dual: tránh ghi lại read-model my-classes ở mọi lần UI poll.
const MY_CLASSES_SYNC_TTL_SEC = Math.max(1, Number(process.env.MY_CLASSES_SYNC_TTL_SEC || 10));

const registerRateLimit = rateLimit({
    scope: 'register',
    limit: REGISTER_RATE_LIMIT,
    windowSec: REGISTER_RATE_WINDOW_SEC,
});
const writeRateLimit = rateLimit({
    scope: 'write',
    limit: WRITE_RATE_LIMIT,
    windowSec: REGISTER_RATE_WINDOW_SEC,
});
const admission = createAdmission({ maxConcurrent: REGISTER_MAX_INFLIGHT });

// Khóa theo tài khoản ở Gateway, bao trọn chuỗi đọc-kiểm tra-ghi.
// Cần thiết vì một tài khoản có thể mở 2 tab (hoặc 2 trình duyệt) và bấm
// đăng ký 2 lớp khác node cùng lúc. Khóa ở từng Node là không đủ: hai Node
// khác DB nên không loại trừ nhau, dẫn tới cả hai đều thấy "không trùng lịch".
// TTL đủ dài cho một request chậm; khóa được nhả ngay khi response kết thúc.
const GATEWAY_LOCK_TTL_MS = Math.max(5000, Number(process.env.GATEWAY_LOCK_TTL_MS || 30000));
const GATEWAY_LOCK_WAIT_MS = Math.max(0, Number(process.env.GATEWAY_LOCK_WAIT_MS || 3000));

function studentWriteLock(req, res, next) {
    const maSv = req.authUser?.ma_sv;
    if (!maSv) return next();

    acquireLock(`lock:gateway:student:${maSv}`, {
        ttlMs: GATEWAY_LOCK_TTL_MS,
        waitMs: GATEWAY_LOCK_WAIT_MS,
    }).then(handle => {
        if (!handle) {
            res.set('Retry-After', '1');
            return res.status(429).json({
                error: 'Tài khoản đang thao tác ở tab khác. Vui lòng chờ trong giây lát.',
                code: 'ACCOUNT_BUSY',
            });
        }

        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            handle.release();
        };

        // Client có thể đã ngắt kết nối trong lúc chờ khóa.
        if (res.writableEnded || res.destroyed) {
            release();
            return;
        }

        res.once('finish', release);
        res.once('close', release);
        return next();
    }).catch(next);
}

// ==================== HẠN CHÓT TOÀN REQUEST ====================
// Lưới an toàn cuối cùng: dù một bước nào đó chậm bất thường, request cũng
// không được giữ quá GATEWAY_REQUEST_TIMEOUT_MS. Khi hết hạn, controller bị
// abort (hủy các fetch đang chờ) và client nhận 504 ngay.
const GATEWAY_REQUEST_TIMEOUT_MS = Math.max(
    3000,
    Number(process.env.GATEWAY_REQUEST_TIMEOUT_MS || 15000),
);

// Kiểm tra tiên quyết là bước chặn đăng ký: phải có hạn rõ ràng nhưng đủ
// rộng cho một query batch nhiều môn. Quá hạn -> fail-closed (không cho ghi).
const PREREQUISITE_TIMEOUT_MS = Math.max(
    500,
    Number(process.env.PREREQUISITE_TIMEOUT_MS || 3000),
);

function requestDeadline(req, res, next) {
    const controller = new AbortController();
    req.signal = controller.signal;
    req.timedOut = false;

    const timer = setTimeout(() => {
        req.timedOut = true;
        controller.abort();
        if (!res.headersSent) {
            res.set('Retry-After', '2');
            res.status(504).json({
                error: 'Gateway xử lý quá lâu (một service không phản hồi). Vui lòng thử lại.',
                code: 'GATEWAY_TIMEOUT',
            });
        }
    }, GATEWAY_REQUEST_TIMEOUT_MS);
    if (timer.unref) timer.unref();

    res.once('finish', () => clearTimeout(timer));
    res.once('close', () => {
        clearTimeout(timer);
        // Client bỏ đi -> hủy lời gọi ra ngoài để không chiếm connection.
        controller.abort();
    });

    next();
}

// Trả lỗi thống nhất cho các route có gọi service ngoài.
function sendRouteError(res, err, fallbackMessage) {
    if (res.headersSent) return;
    if (err && err.code === 'REQUEST_ABORTED') {
        // Client đã ngắt kết nối, không cần trả lời.
        return;
    }
    if (err && err.retryAfterMs) {
        res.set('Retry-After', String(Math.max(1, Math.ceil(err.retryAfterMs / 1000))));
    }
    if (err && err.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: `${fallbackMessage}: ${err ? err.message : 'lỗi không xác định'}` });
}

// ==================== ĐỊNH TUYẾN LỚP NHANH ====================
// Trước đây mỗi lần đăng ký/hủy, Gateway tải TOÀN BỘ lớp của cả 3 node rồi
// mới tìm 1 lớp. Với hàng nghìn request, đó là lượng truy vấn khổng lồ.
// resolveTargetClass chỉ lấy đúng lớp cần dùng và cache metadata ở Redis.
async function isProbablyFull(maLop) {
    const redis = getRedis();
    if (!redis) return false;
    try {
        const raw = await withTimeout(redis.get(`slot:avail:${maLop}`), 300, 'slotGate');
        return raw !== null && raw !== undefined && Number(raw) <= 0;
    } catch {
        return false;
    }
}

async function resolveTargetClass(maLop, { signal } = {}) {
    const key = `catalog:class:${maLop}`;
    const redis = getRedis();

    if (redis) {
        try {
            const raw = await withTimeout(redis.get(key), 500, 'classMeta');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.ma_lop) return parsed;
            }
        } catch {
            // Bỏ qua cache, hỏi node.
        }
    }

    const nodeNames = Object.keys(NODE_CONFIG);
    const results = await Promise.allSettled(
        nodeNames.map(node =>
            fetchNode(node, `${REG_PATH}/classes/${encodeURIComponent(maLop)}`, { signal })
        )
    );

    let target = null;
    const failures = [];
    results.forEach((result, index) => {
        const node = nodeNames[index];
        if (result.status === 'rejected') {
            failures.push({ node, error: result.reason?.message || 'unknown' });
            return;
        }
        const row = result.value?.data || result.value;
        if (!target && row && row.ma_lop === maLop) target = row;
    });

    if (target) {
        if (redis) {
            try {
                await withTimeout(
                    redis.set(key, JSON.stringify(target), { EX: CLASS_META_TTL_SEC }),
                    500,
                    'classMetaSet',
                );
            } catch {
                // Cache best-effort.
            }
        }
        return target;
    }

    // Không tìm thấy lớp NHƯNG có node không trả lời: không được kết luận
    // "lớp không tồn tại" (có thể lớp nằm đúng ở node đang sập). Fail-closed
    // để tránh đăng ký/hủy sai.
    if (failures.length > 0) {
        throw makeError(
            503,
            'CLASS_LOOKUP_INCOMPLETE',
            `Không xác định được lớp ${maLop} vì node ${failures.map(f => f.node).join(', ')} không phản hồi. Vui lòng thử lại sau.`,
            { nodes: failures.map(f => f.node) },
        );
    }

    return null;
}

async function syncSharedRegistrations(maSv, registrations, status = null) {
    // Chế độ kafka: Sync Service chịu trách nhiệm ghi Shared DB.
    if (!DIRECT_SHARED_SYNC) return;

    for (const registration of registrations) {
        const registrationStatus = status || registration.trang_thai;
        if (!['PENDING', 'CONFIRMED', 'CANCELLED'].includes(registrationStatus)) continue;

        // Upsert có điều kiện (compare-and-set theo trạng thái) để tránh LOST UPDATE:
        // - Không cho một thao tác PENDING đến muộn ghi đè trạng thái CONFIRMED.
        // - Không cho CONFIRMED "hồi sinh" một đăng ký đã CANCELLED.
        // - CANCELLED -> PENDING vẫn được phép (sinh viên đăng ký lại lớp).
        // Khi dùng Kafka (mặc định), hàm này không chạy; Sync Consumer đã có
        // thêm last_event_id để chống event đến sai thứ tự.
        await pools.shared.query(`
            INSERT INTO dang_ky_hoc_phan
                (ma_sv, ma_lhp, ma_mon, ngay_dang_ky, trang_thai, thoi_gian_huy)
            VALUES (
                $1, $2, $3, COALESCE($4, CURRENT_TIMESTAMP), $5,
                CASE WHEN $5 = 'CANCELLED' THEN CURRENT_TIMESTAMP ELSE NULL END
            )
            ON CONFLICT (ma_sv, ma_lhp) DO UPDATE
            SET ma_mon = COALESCE(EXCLUDED.ma_mon, dang_ky_hoc_phan.ma_mon),
                trang_thai = EXCLUDED.trang_thai,
                thoi_gian_huy = CASE
                    WHEN EXCLUDED.trang_thai = 'CANCELLED'
                        THEN COALESCE(dang_ky_hoc_phan.thoi_gian_huy, CURRENT_TIMESTAMP)
                    ELSE NULL
                END,
                synced_at = CURRENT_TIMESTAMP
            WHERE NOT (
                    dang_ky_hoc_phan.trang_thai = 'CONFIRMED'
                    AND EXCLUDED.trang_thai = 'PENDING'
                  )
              AND NOT (
                    dang_ky_hoc_phan.trang_thai = 'CANCELLED'
                    AND EXCLUDED.trang_thai = 'CONFIRMED'
                  )
        `, [
            maSv,
            registration.ma_lop,
            registration.ma_mon,
            registration.thoi_gian_dang_ky,
            registrationStatus,
        ]);
    }
}

// Middleware kiểm tra đăng nhập
const requireAuth = (req, res, next) => {
    if (req.authError) {
        return res.status(401).json({
            error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
            code: req.authError,
        });
    }
    if (!req.authUser) {
        return res.status(401).json({ error: 'Vui lòng đăng nhập.', code: 'UNAUTHENTICATED' });
    }
    next();
};

// Helper: kiểm tra trùng lịch
function findOverlap(existingLichHoc, newLichHoc) {
    for (const sNew of newLichHoc || []) {
        for (const sOld of existingLichHoc || []) {
            if (sNew.thu === sOld.thu &&
                sNew.tiet_bat_dau <= sOld.tiet_ket_thuc &&
                sNew.tiet_ket_thuc >= sOld.tiet_bat_dau) {
                return { sNew, sOld };
            }
        }
    }
    return null;
}

const requireLecturer = (req, res, next) => {
    if (req.authUser?.vai_tro !== 'GIANG_VIEN') {
        return res.status(403).json({ error: 'Chỉ giảng viên mới được sử dụng chức năng chấm điểm.' });
    }
    next();
};

async function getPrerequisiteError(maSv, target, activeRegistrations, signal) {
    const result = await fetchEvaluate('/api/evaluate/prerequisites/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            ma_sv: maSv,
            ma_mon: target.ma_mon,
            hoc_ky: target.hoc_ky,
            nam_hoc: target.nam_hoc,
            active_registrations: activeRegistrations,
        }),
        signal,
        timeoutMs: PREREQUISITE_TIMEOUT_MS,
    });
    return result.error;
}

// ============================================================
// ĐỌC LỊCH ĐĂNG KÝ CHỊU ĐƯỢC NODE SẬP
// Các bước check trùng lịch / tiên quyết trước đây bắt buộc đủ 3 node
// trả lời. Điều đó khiến sinh viên KHÔNG đăng ký được dù node đang môn
// mình cần vẫn sống (một khoa khác sập là chặn cả hệ thống).
//
// Chiến lược:
//   1. Hỏi từng node (đã có failover chính/phụ bên trong callNode).
//   2. Node nào vẫn không trả lời -> đọc read-model dang_ky_hoc_phan
//      trong Shared DB (Sync Service ghi từ Kafka outbox).
//   3. Không bao giờ throw vì node sập; chỉ đánh dấu degraded.
// Node đích vẫn là chốt chặn cuối: nó tự kiểm tra trùng lớp/trùng môn/
// sĩ số trong chính Node DB của nó trước khi ghi.
// ============================================================
async function loadActiveRegistrations(maSv, { signal } = {}) {
    const nodeNames = Object.keys(NODE_CONFIG);
    const byNode = Object.fromEntries(nodeNames.map(node => [node, []]));
    const failedNodes = [];

    const results = await Promise.allSettled(nodeNames.map(node =>
        fetchNode(
            node,
            `${REG_PATH}/my-classes?ma_sv=${encodeURIComponent(maSv)}`,
            { headers: { 'x-user-ma-sv': maSv }, signal },
        )
    ));

    results.forEach((result, index) => {
        const node = nodeNames[index];
        if (result.status === 'fulfilled') {
            byNode[node].push(...normalizeArray(result.value));
        } else {
            failedNodes.push(node);
        }
    });

    if (failedNodes.length > 0) {
        try {
            // Khi vẫn còn node trả lời, chỉ lấy phần của các khoa hỏng để
            // không nhân đôi bản ghi. Khi tất cả hỏng, lấy cả bản ghi chưa
            // có ma_khoa (event cũ).
            const includeUnknown = failedNodes.length === nodeNames.length;
            const { rows } = await pools.shared.query(`
                SELECT ma_lhp AS ma_lop, ma_mon, ma_khoa, hoc_ky, nam_hoc,
                       ngay_dang_ky AS thoi_gian_dang_ky, trang_thai
                FROM dang_ky_hoc_phan
                WHERE ma_sv = $1
                  AND trang_thai IN ('PENDING','CONFIRMED')
                  AND (ma_khoa = ANY($2::text[]) OR ($3::boolean AND ma_khoa IS NULL))
                ORDER BY ngay_dang_ky DESC
            `, [maSv, failedNodes, includeUnknown]);

            rows.forEach((row) => {
                const node = String(row.ma_khoa || '').toUpperCase();
                if (byNode[node]) byNode[node].push(row);
            });
        } catch (err) {
            // Shared DB projection cũng lỗi: tiếp tục với dữ liệu partial
            // thay vì chặn đăng ký. Node đích vẫn tự kiểm tra ở tầng DB.
            console.warn('[loadActiveRegistrations] Shared DB projection lỗi:', err.message);
        }
    }

    // Lớp lấy từ projection không có lich_hoc -> bổ sung từ cache/endpoint
    // metadata để vẫn so được trùng lịch. Best-effort, không chặn request.
    const all = nodeNames.flatMap(node => byNode[node]);
    await Promise.all(all.map(async (registration) => {
        if (Array.isArray(registration.lich_hoc)) return;
        try {
            const meta = await resolveTargetClass(registration.ma_lop, { signal });
            if (meta && Array.isArray(meta.lich_hoc)) registration.lich_hoc = meta.lich_hoc;
        } catch {
            // Không lấy được metadata -> bỏ qua check trùng lịch của lớp này.
        }
    }));

    return { registrations: all, byNode, failedNodes };
// confirm-all có thể có nhiều lớp PENDING. Trước đây gọi check tuần tự từng
// môn (N query Shared DB). Nay gom thành một lần check-batch để Evaluate chỉ
// đọc catalog/điểm một lần (và thường xuyên trúng cache).
async function getPrerequisiteErrorBatch(maSv, registrations, activeRegistrations, signal) {
    const targets = [];
    const seen = new Set();

    for (const registration of registrations) {
        if (!registration || typeof registration.ma_mon !== 'string' || !registration.ma_mon) {
            continue;
        }
        const hocKy = typeof registration.hoc_ky === 'string' ? registration.hoc_ky : '';
        const namHoc = typeof registration.nam_hoc === 'string' ? registration.nam_hoc : '';
        const key = `${registration.ma_mon}|${hocKy}|${namHoc}`;
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push({ ma_mon: registration.ma_mon, hoc_ky: hocKy, nam_hoc: namHoc });
    }

    if (targets.length === 0) return null;

    // Evaluate giới hạn 100 môn/lần; chia lô để không hồi quy với danh sách lớn.
    const results = {};
    for (let offset = 0; offset < targets.length; offset += 100) {
        const chunk = targets.slice(offset, offset + 100);
        const batch = await fetchEvaluate('/api/evaluate/prerequisites/check-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ma_sv: maSv,
                targets: chunk,
                active_registrations: activeRegistrations,
            }),
            signal,
            timeoutMs: PREREQUISITE_TIMEOUT_MS,
        });
        Object.assign(results, batch?.results || {});
    }

    // Giữ đúng thứ tự/lý do như khi kiểm tra từng lớp.
    for (const registration of registrations) {
        const info = results[registration?.ma_mon];
        if (info && info.eligible === false && info.error) return info.error;
    }
    return null;
}

// Chế độ sync/dual: UI poll my-classes rất thường xuyên, không cần upsert
// Shared DB mỗi lần. Các thao tác register/confirm/cancel vẫn sync ngay.
async function syncMyClassesReadModel(maSv, registrations) {
    if (!DIRECT_SHARED_SYNC) return;

    const redis = getRedis();
    const key = `sync:my-classes:${maSv}`;
    if (redis) {
        try {
            const raw = await withTimeout(redis.get(key), 300, 'myClassesSyncGate');
            if (raw) return;
        } catch {
            // Không có marker -> vẫn sync như cũ.
        }
    }

    await syncSharedRegistrations(maSv, registrations);

    if (redis) {
        try {
            await withTimeout(
                redis.set(key, '1', { EX: MY_CLASSES_SYNC_TTL_SEC }),
                300,
                'myClassesSyncGateSet',
            );
        } catch {
            // Bỏ qua.
        }
    }
}

app.get('/api/grades', requireAuth, requireLecturer, requestDeadline, async (req, res) => {
    try {
        res.json(await fetchEvaluate('/api/evaluate/students', { signal: req.signal }));
    } catch (err) {
        console.error('[GET /api/grades]', err.code || err.message);
        sendRouteError(res, err, 'Không tải được điểm');
    }
});

app.get('/api/grades/:ma_sv/prerequisite-courses', requireAuth, requireLecturer, requestDeadline, async (req, res) => {
    try {
        const studentId = encodeURIComponent(req.params.ma_sv);
        res.json(await fetchEvaluate(
            `/api/evaluate/students/${studentId}/prerequisite-courses`,
            { signal: req.signal },
        ));
    } catch (err) {
        console.error('[GET /api/grades/:ma_sv/prerequisite-courses]', err.code || err.message);
        sendRouteError(res, err, 'Không tải được môn tiên quyết');
    }
});

app.post('/api/grades', requireAuth, requireLecturer, requestDeadline, async (req, res) => {
    try {
        res.json(await fetchEvaluate('/api/evaluate/grades', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(req.body || {}),
            signal: req.signal,
        }));
    } catch (err) {
        console.error('[POST /api/grades]', err.code || err.message);
        sendRouteError(res, err, 'Không lưu được điểm');
    }
});

// ==================== 1. ĐỢT ĐĂNG KÝ (Shared DB) ====================
app.get('/api/registration/periods', requireAuth, async (req, res) => {
    try {
        res.json(await loadRegistrationPeriods());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 2. MÔN HỌC (Shared DB) ====================
app.get('/api/registration/courses', requireAuth, async (req, res) => {
    try {
        const { ma_khoa } = req.query;
        const khoa = ma_khoa ? ma_khoa.toUpperCase() : null;
        const cacheKey = `catalog:courses:${khoa || 'ALL'}`;

        const rows = await cachedSharedRead(cacheKey, COURSES_CACHE_TTL_SEC, async () => {
            let sql = `
                SELECT d.ma_mon, d.ten_mon, d.so_tin_chi, d.ma_khoa, k.ten_khoa
                FROM danh_muc_mon_hoc d
                LEFT JOIN khoa k ON d.ma_khoa = k.ma_khoa
                WHERE d.trang_thai = 'ACTIVE'
            `;
            const params = [];
            if (khoa) {
                params.push(khoa);
                sql += ` AND d.ma_khoa = $1`;
            }
            sql += ` ORDER BY d.ma_mon`;
            const result = await pools.shared.query(sql, params);
            return result.rows;
        });

        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 3. AGGREGATOR: LỚP TỪ 3 NODE ====================
app.get('/api/registration/classes', requireAuth, requestDeadline, async (req, res) => {
    try {
        const { ma_khoa } = req.query;
        const nodes = ma_khoa ? [ma_khoa.toUpperCase()] : Object.keys(NODE_CONFIG);

        // Gọi song song + timeout ngắn: một node sập không được kéo cả
        // danh sách lớp chờ theo. Node lỗi bị loại khỏi kết quả và được
        // báo qua header X-Degraded-Nodes.
        const promises = nodes.map(node =>
            fetchNode(node, `${REG_PATH}/classes`, { signal: req.signal })
                .then(r => ({ ok: true, data: normalizeArray(r), node }))
                .catch(e => ({ ok: false, data: [], node, error: e.message, code: e.code }))
        );
        const results = await Promise.all(promises);

        const failures = results.filter(r => !r.ok);
        if (failures.length) {
            console.warn('[Aggregator/classes] Node fail:',
                failures.map(f => `${f.node}: ${f.error}`).join(' | '));
        }

        if (failures.length === results.length) {
            return res.status(503).json({
                error: 'Không node nào phản hồi. Vui lòng thử lại sau.',
                code: 'ALL_NODES_UNAVAILABLE',
                nodes: failures.map(f => f.node),
            });
        }

        setDegradedHeader(res, failures);
        const all = results.flatMap(r => r.data);
        res.json(all);
    } catch (err) {
        sendRouteError(res, err, 'Lỗi Aggregator');
    }
});

// ==================== 4. ĐIỀU KIỆN TIÊN QUYẾT CHO UI ====================
// Trả về đủ/thiếu điều kiện cho các môn đang mở, kèm lý do cụ thể để
// frontend hiển thị và khoá nút đăng ký. Server vẫn là chốt chặn cuối:
// dù client bị sửa, POST /register vẫn kiểm tra lại và từ chối nếu thiếu.
app.get('/api/registration/prerequisites', requireAuth, requestDeadline, async (req, res) => {
    const maSv = req.authUser.ma_sv;
    if (!maSv) return res.status(403).json({ error: 'Tài khoản không phải sinh viên.' });

    try {
        const period = pickActivePeriod(await loadRegistrationPeriods());

        const nodeNames = Object.keys(NODE_CONFIG);
        const classResults = await Promise.allSettled(nodeNames.map(node =>
            fetchNode(node, `${REG_PATH}/classes`, { signal: req.signal })
        ));
        const { registrations: activeRegistrations, failedNodes } =
            await loadActiveRegistrations(maSv, { signal: req.signal });

        const failedClassNodes = nodeNames.filter((_, i) => classResults[i].status === 'rejected');
        const degraded = [...new Set([...failedNodes, ...failedClassNodes])];
        if (degraded.length > 0) {
            setDegradedHeader(res, degraded.map(node => ({ node })));
            console.warn('[GET /api/registration/prerequisites] node không phản hồi:', degraded.join(', '));
        }

        const classes = nodeNames.flatMap((_, i) =>
            classResults[i].status === 'fulfilled' ? normalizeArray(classResults[i].value) : []
        );

        // Mỗi môn chỉ hỏi một lần; giữ đúng học kỳ/năm học của lớp để xét SONG_HANH.
        const targets = [];
        const seenSubjects = new Set();
        for (const row of classes) {
            if (!row || !row.ma_mon || seenSubjects.has(row.ma_mon)) continue;
            seenSubjects.add(row.ma_mon);
            targets.push({
                ma_mon: row.ma_mon,
                hoc_ky: row.hoc_ky || period?.hoc_ky || '',
                nam_hoc: row.nam_hoc || period?.nam_hoc || '',
            });
        }

        let batch = { results: {} };
        if (targets.length > 0) {
            batch = await fetchEvaluate('/api/evaluate/prerequisites/check-batch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ma_sv: maSv,
                    targets,
                    active_registrations: activeRegistrations,
                }),
                signal: req.signal,
                timeoutMs: PREREQUISITE_TIMEOUT_MS,
            });
        }

        // Chỉ trả các môn thực sự có điều kiện tiên quyết.
        const subjects = {};
        for (const [maMon, info] of Object.entries(batch.results || {})) {
            if (!info || !Array.isArray(info.requirements) || info.requirements.length === 0) {
                continue;
            }
            subjects[maMon] = {
                eligible: Boolean(info.eligible),
                error: info.error || null,
                requirements: info.requirements,
            };
        }

        res.json({
            hoc_ky: period?.hoc_ky || null,
            nam_hoc: period?.nam_hoc || null,
            subjects,
        });
    } catch (err) {
        console.error('[GET /api/registration/prerequisites]', err.code || err.message);
        sendRouteError(res, err, 'Không tải được điều kiện tiên quyết');
    }
});

// ==================== 4. AGGREGATOR: LỚP SV ĐÃ ĐĂNG KÝ ====================
app.get('/api/registration/my-classes', requireAuth, requestDeadline, async (req, res) => {
    const maSv = req.authUser.ma_sv;
    if (!maSv) return res.json([]);

    try {
        const { registrations: all, failedNodes } =
            await loadActiveRegistrations(maSv, { signal: req.signal });

        if (failedNodes.length > 0) {
            console.warn('[Aggregator/my-classes] node không phản hồi:', failedNodes.join(', '));
            setDegradedHeader(res, failedNodes.map(node => ({ node })));
        }
        if (failedNodes.length >= Object.keys(NODE_CONFIG).length) {
            return res.status(503).json({
                error: 'Không node nào phản hồi và không đọc được dữ liệu dự phòng.',
                code: 'ALL_NODES_UNAVAILABLE',
                nodes: failedNodes,
            });
        }

        setDegradedHeader(res, failures);

        const all = results.flatMap(r => r.data);

        await syncMyClassesReadModel(maSv, all);

        res.json(all);
    } catch (err) {
        console.error('[Aggregator/my-classes shared DB sync]', err);
        sendRouteError(res, err, 'Lỗi tải lớp đã đăng ký');
    }
});

// ==================== 5. ROUTER: ĐĂNG KÝ ====================
app.post('/api/registration/register', requireAuth, registerRateLimit, admission, studentWriteLock, requestDeadline, async (req, res) => {
    // Cùng 1 key cho mọi lần retry sang node phụ (timeout/5xx).
    const idempotencyKey = randomUUID();
    const ma_lop = req.body.ma_lop || req.body.ma_lhp;
    const maSv = req.authUser.ma_sv;

    if (!ma_lop) return res.status(400).json({ error: 'Thiếu mã lớp.' });
    if (!maSv) return res.status(403).json({ error: 'Tài khoản không phải sinh viên.' });

    try {
        // Chặn sớm tại Gateway: lớp đã hết chỗ theo bộ đếm Redis thì không
        // cần gọi DB/Evaluate/node nữa. Đây là van xả chính khi hàng nghìn
        // sinh viên cùng tranh slot cuối.
        if (await isProbablyFull(ma_lop)) {
            return res.status(409).json({
                error: 'Lớp đã hết chỗ.',
                code: 'CLASS_FULL',
            });
        }

        // A. Lấy lớp đã đăng ký (check trùng lịch / tiên quyết).
        // Node sập KHÔNG còn chặn đăng ký: phần thiếu được lấy từ read-model
        // Shared DB. Node đích vẫn tự kiểm tra trùng/sĩ số trong Node DB.
        const { registrations: allMy, failedNodes } =
            await loadActiveRegistrations(maSv, { signal: req.signal });
        if (failedNodes.length > 0) {
            setDegradedHeader(res, failedNodes.map(node => ({ node })));
            console.warn('[POST /register] dùng projection cho node:', failedNodes.join(', '));
        }

        // B. Chỉ lấy đúng lớp đích (cache Redis + endpoint nhẹ theo PK)
        const target = await resolveTargetClass(ma_lop, { signal: req.signal });
        if (!target) return res.status(404).json({ error: 'Lớp không tồn tại.' });

        const prerequisiteResult = await getPrerequisiteError(maSv, target, allMy, req.signal);
        if (prerequisiteResult) {
            return res.status(400).json({
                error: prerequisiteResult,
                code: 'PREREQUISITE_NOT_MET',
            });
        }

        // C. Kiểm tra trùng lịch
        for (const existing of allMy) {
            const overlap = findOverlap(existing.lich_hoc, target.lich_hoc);
            if (overlap) {
                return res.status(400).json({
                    error: `Trùng lịch: Thứ ${overlap.sNew.thu} tiết `
                        + `${overlap.sNew.tiet_bat_dau}-${overlap.sNew.tiet_ket_thuc} `
                        + `với lớp ${existing.ma_lop} (${existing.ten_mon || existing.ma_mon}).`
                });
            }
        }

        // D. Gọi node đích
        const targetNode = (target.ma_khoa || '').toUpperCase();
        if (!NODE_CONFIG[targetNode]) {
            return res.status(500).json({ error: `Không tìm thấy node cho khoa ${target.ma_khoa}` });
        }

        if (req.timedOut) return;

        let result;
        try {
            result = await fetchNode(targetNode, `${REG_PATH}/register`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-user-ma-sv': maSv,
                    'x-idempotency-key': idempotencyKey,
                },
                body: JSON.stringify({ ma_lop }),
                signal: req.signal,
            });
        } catch (err) {
            // Node quá tải / tạm thời không gọi được -> xếp hàng bền bỉ thay vì
            // trả lỗi cho sinh viên. Dùng CHUNG idempotency key với luồng trực
            // tiếp nên worker retry KHÔNG ghi trùng dù node đã xử lý nửa đường.
            if (QUEUE_ENABLED && !req.timedOut && isQueueableWriteError(err)) {
                try {
                    const queued = await enqueueRegistrationRequest(pools.shared, {
                        idempotencyKey,
                        maSv,
                        maLop: ma_lop,
                        maKhoa: targetNode,
                        hocKy: target.hoc_ky,
                        namHoc: target.nam_hoc,
                    });
                    console.warn(
                        `[POST /register] xếp hàng ${queued.requestId}: ${err.code || err.message}`
                    );
                    return res.status(202).json({
                        ok: true,
                        queued: true,
                        requestId: queued.requestId,
                        statusUrl: `/api/registration/requests/${queued.requestId}`,
                        message: 'Yêu cầu đã được tiếp nhận, đang xử lý.',
                    });
                } catch (queueError) {
                    // Fail-open: lỗi hàng đợi không được làm mất lỗi gốc.
                    console.error('[POST /register] enqueue thất bại:', queueError.message);
                }
            }
            throw err;
        }
        try {
            await syncSharedRegistrations(maSv, [{
                ma_lop,
                ma_mon: target.ma_mon,
                trang_thai: 'PENDING',
            }]);
        } catch (sharedDbError) {
            try {
                await fetchNode(targetNode, `${REG_PATH}/cancel`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-user-ma-sv': maSv,
                    },
                    body: JSON.stringify({ ma_lop }),
                });
            } catch (rollbackError) {
                console.error('[Registration hold compensation failed]', rollbackError);
            }
            throw sharedDbError;
        }
        return res.json(result);
    } catch (err) {
        console.error('[POST /api/registration/register]', err.code || err.message);
        return sendRouteError(res, err, 'Lỗi Router Đăng ký');
    }
});

// ==================== 5b. TRẠNG THÁI YÊU CẦU XẾP HÀNG ====================
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

app.get('/api/registration/requests/:requestId', requireAuth, async (req, res) => {
    const maSv = req.session.user.ma_sv;
    const requestId = req.params.requestId;
    if (!maSv) return res.status(403).json({ error: 'Tài khoản không phải sinh viên.' });
    if (!UUID_PATTERN.test(requestId)) {
        return res.status(400).json({ error: 'Mã yêu cầu không hợp lệ.' });
    }

    try {
        const row = await getRegistrationRequest(pools.shared, requestId, maSv);
        if (!row) {
            return res.status(404).json({ error: 'Không tìm thấy yêu cầu đăng ký.' });
        }
        return res.json({
            ok: true,
            requestId: row.request_id,
            status: row.status,
            maLop: row.ma_lop,
            attempts: row.attempts,
            message: row.status === 'FAILED'
                ? (row.error || 'Yêu cầu xử lý thất bại.')
                : null,
            response: row.status === 'SUCCEEDED' ? row.response : null,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        });
    } catch (err) {
        return sendRouteError(res, err, 'Lỗi tra cứu yêu cầu đăng ký');
    }
});

// ==================== 6. ROUTER: XÁC NHẬN TẤT CẢ SLOT ĐANG GIỮ ====================
app.post('/api/registration/confirm-all', requireAuth, writeRateLimit, admission, studentWriteLock, requestDeadline, async (req, res) => {
const idempotencyKey = randomUUID();
const maSv = req.authUser.ma_sv;
    const confirmed = [];

    if (!maSv) return res.status(403).json({ error: 'Tài khoản không phải sinh viên.' });

    try {
        // Đọc từng node; phần của node sập lấy từ Shared DB projection.
        // Không fail-closed vì một khoa khác sập không được chặn xác nhận
        // các lớp đang giữ ở khoa còn sống.
        const { byNode, failedNodes } =
            await loadActiveRegistrations(maSv, { signal: req.signal });
        if (failedNodes.length > 0) {
            setDegradedHeader(res, failedNodes.map(node => ({ node })));
            console.warn('[POST /confirm-all] dùng projection cho node:', failedNodes.join(', '));
        }

        const registrationsByNode = Object.keys(NODE_CONFIG).map(node => {
            const registrations = byNode[node] || [];
            return {
                node,
                registrations,
                pending: registrations.filter(registration => registration.trang_thai === 'PENDING'),
            };
        });
        const pendingByNode = registrationsByNode.filter(item => item.pending.length > 0);

        if (pendingByNode.length === 0) {
            return res.status(400).json({ error: 'Bạn chưa có học phần nào đang giữ chỗ.' });
        }

        const activeRegistrations = registrationsByNode.flatMap(item => item.registrations);
        const prerequisiteResult = await getPrerequisiteErrorBatch(
            maSv,
            pendingByNode.flatMap(item => item.pending),
            activeRegistrations,
            req.signal,
        );
        if (prerequisiteResult) {
            return res.status(400).json({
                error: prerequisiteResult,
                code: 'PREREQUISITE_NOT_MET',
            });
        }

        if (req.timedOut) return;

        const expiredLops = [];
        for (const { node, pending } of pendingByNode) {
            const maLops = pending.map(registration => registration.ma_lop);
            let result;
            try {
                result = await fetchNode(node, `${REG_PATH}/confirm-batch`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-user-ma-sv': maSv,
                        'x-idempotency-key': idempotencyKey,
                    },
                    body: JSON.stringify({ ma_lop: maLops }),
                    signal: req.signal,
                });
            } catch (err) {
                // Node đã dọn hold hết hạn và không còn lớp nào xác nhận được.
                // Không coi đây là lỗi hạ tầng; ghi nhận để báo cho người dùng.
                if (err && err.code === 'HOLD_EXPIRED') {
                    expiredLops.push(...maLops);
                    continue;
                }
                throw err;
            }

            // Node chỉ trả về các lớp thực sự đã CONFIRMED. Không tin mù
            // danh sách pending ban đầu vì một hold có thể vừa hết hạn.
            const confirmedOnNode = new Set(
                Array.isArray(result?.ma_lop) ? result.ma_lop : maLops
            );
            confirmed.push(...pending.filter(registration => confirmedOnNode.has(registration.ma_lop)));

            if (Array.isArray(result?.ma_lop_het_han)) {
                expiredLops.push(...result.ma_lop_het_han);
            }
        }

        if (confirmed.length === 0) {
            return res.status(409).json({
                error: 'Không có học phần nào được xác nhận: tất cả đã hết hạn giữ chỗ hoặc không còn hiệu lực. Vui lòng đăng ký lại.',
                code: 'HOLD_EXPIRED',
                ma_lop_het_han: [...new Set(expiredLops)],
            });
        }

        await syncSharedRegistrations(maSv, confirmed, 'CONFIRMED');
        // Chế độ sync/dual: đẩy luôn CANCELLED cho các hold vừa hết hạn để
        // Shared DB read-model không giữ PENDING sai. Chế độ kafka đã có
        // outbox COURSE_CANCELLED từ node.
        if (expiredLops.length > 0) {
            const expiredSet = new Set(expiredLops);
            const expiredRegistrations = pendingByNode
                .flatMap(item => item.pending)
                .filter(registration => expiredSet.has(registration.ma_lop));
            await syncSharedRegistrations(maSv, expiredRegistrations, 'CANCELLED');
        }

        return res.json({
            ok: true,
            trang_thai: 'CONFIRMED',
            ma_lop: confirmed.map(registration => registration.ma_lop),
            ma_lop_het_han: [...new Set(expiredLops)],
            message: `Đã hoàn tất đăng ký ${confirmed.length} học phần.`
                + (expiredLops.length > 0
                    ? ` ${new Set(expiredLops).size} học phần đã hết hạn giữ chỗ và bị hủy.`
                    : ''),
        });
    } catch (err) {
        if (confirmed.length > 0) {
            try {
                await syncSharedRegistrations(maSv, confirmed, 'CONFIRMED');
            } catch (syncError) {
                console.error('[Confirm-all shared DB sync failed]', syncError);
            }
            if (res.headersSent) return;
            return res.status(err.status || 500).json({
                error: `Đã xác nhận một phần (${confirmed.map(reg => reg.ma_lop).join(', ')}); phần còn lại chưa hoàn tất. ${err.message}`,
                ma_lop_da_xac_nhan: confirmed.map(registration => registration.ma_lop),
            });
        }
        return sendRouteError(res, err, 'Lỗi xác nhận đăng ký');
    }
});

// ==================== 7. ROUTER: HỦY ====================
app.post('/api/registration/cancel', requireAuth, writeRateLimit, admission, studentWriteLock, requestDeadline, async (req, res) => {
    const idempotencyKey = randomUUID();
    const ma_lop = req.body.ma_lop || req.body.ma_lhp;
    const maSv = req.authUser.ma_sv;

    if (!ma_lop) return res.status(400).json({ error: 'Thiếu mã lớp.' });
    if (!maSv) return res.status(403).json({ error: 'Tài khoản không phải sinh viên.' });

    try {
        const target = await resolveTargetClass(ma_lop, { signal: req.signal });
        if (!target) return res.status(404).json({ error: 'Không tìm thấy lớp.' });

        const targetNode = (target.ma_khoa || '').toUpperCase();
        if (!NODE_CONFIG[targetNode]) {
            return res.status(500).json({ error: `Không tìm thấy node cho khoa ${target.ma_khoa}` });
        }

        if (req.timedOut) return;

        const result = await fetchNode(targetNode, `${REG_PATH}/cancel`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-ma-sv': maSv,
                'x-idempotency-key': idempotencyKey,
            },
            body: JSON.stringify({ ma_lop }),
            signal: req.signal,
        });
        await syncSharedRegistrations(maSv, [{
            ma_lop,
            ma_mon: target.ma_mon,
            trang_thai: 'CANCELLED',
        }]);
        return res.json(result);
    } catch (err) {
        console.error('[POST /api/registration/cancel]', err.code || err.message);
        return sendRouteError(res, err, 'Lỗi Router Hủy');
    }
});

// ==================== 8. HEALTH CHECK ====================
// Liveness: chỉ kiểm tra chính Gateway, không phụ thuộc Node/DB. Dùng cho
// load balancer để không "giết" Gateway chỉ vì một node khoa đang sập.
app.get('/api/health/live', (req, res) => {
    res.json({ ok: true, service: 'auth-service', uptime: process.uptime() });
});

app.get('/api/health', async (req, res) => {
    // Dò song song + timeout ngắn: health check không được treo 3×3 giây
    // (node) hoặc chờ Neon cold-start hàng chục giây (DB).
    const HEALTH_PROBE_TIMEOUT_MS = Math.max(
        300,
        Number(process.env.HEALTH_PROBE_TIMEOUT_MS || 1500),
    );

    const probeDb = (pool) => new Promise(resolve => {
        const timer = setTimeout(() => resolve('timeout'), HEALTH_PROBE_TIMEOUT_MS);
        if (timer.unref) timer.unref();
        pool.query('SELECT 1')
            .then(() => resolve('ok'))
            .catch(e => resolve('fail: ' + e.message))
            .finally(() => clearTimeout(timer));
    });

    const dbResults = await Promise.all(
        Object.entries(pools).map(async ([name, pool]) => [
            name,
            pool ? await probeDb(pool) : 'not configured',
        ])
    );
    const out = Object.fromEntries(dbResults);

    const nodeNames = Object.keys(NODE_CONFIG);
    const probes = await Promise.all(nodeNames.map(async node => {
        try {
            const r = await fetch(`${primaryNodeUrl(node)}${REG_PATH}/classes`, {
                signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS),
            });
            return [node, r.ok ? 'ok' : `fail: ${r.status}`];
        } catch (e) {
            return [node, 'fail: ' + e.message];
        }
    }));
    out.nodes = Object.fromEntries(probes);

    try {
        const evaluateResponse = await fetch(`${EVALUATE_SERVICE_URL}/health`, {
            signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS),
        });
        out.evaluateService = evaluateResponse.ok ? 'ok' : `fail: ${evaluateResponse.status}`;
    } catch (err) {
        out.evaluateService = `fail: ${err.message}`;
    }

    out.sharedSyncMode = SHARED_SYNC_MODE;
    out.redis = redisInfo();
    out.breakers = nodeClient.snapshot();
    out.degraded = Object.values(out.nodes).some(status => status !== 'ok')
        || out.evaluateService !== 'ok'
        || Object.keys(pools).some(name => out[name] !== 'ok' && out[name] !== 'not configured');

    res.json(out);
});

// ==================== XỬ LÝ LỖI TẬP TRUNG ====================
// Express 5 tự chuyển rejection của route async về đây. Nhờ vậy một lỗi
// nghiệp vụ/lập trình trong request chỉ trả 500 cho đúng request đó, không
// làm sập cả process. Lỗi thật sự không bắt được vẫn do process guard xử lý.
app.use(createErrorHandler({ service: 'auth-service' }));

// ==================== KHỞI CHẠY ====================
const PORT = process.env.AUTH_SERVICE_PORT || 3000;
const server = app.listen(PORT, () => {
    console.log(`🚀 Auth Service & Gateway: http://localhost:${PORT}`);
    console.log(`🔗 Nodes:`);
    Object.entries(NODE_CONFIG).forEach(([k, v]) => console.log(`   - ${k}: ${v.map(url => `${url}${REG_PATH}`).join(', ')}`));
    console.log(`🔗 Evaluate Service: ${EVALUATE_SERVICE_URL}`);
    console.log(`🔁 Shared DB sync mode: ${SHARED_SYNC_MODE}${DIRECT_SHARED_SYNC ? ' (Gateway ghi trực tiếp)' : ' (qua Kafka consumer)'}`);
    console.log(`⏱  Timeout: node GET ${process.env.NODE_READ_TIMEOUT_MS || 2500}ms, node POST ${process.env.NODE_WRITE_TIMEOUT_MS || 8000}ms, evaluate ${process.env.EVALUATE_TIMEOUT_MS || 2000}ms, prerequisite ${PREREQUISITE_TIMEOUT_MS}ms, request ${GATEWAY_REQUEST_TIMEOUT_MS}ms`);
});

// Không giữ socket vô hạn khi client/service đối tác ngừng phản hồi.
installHttpSafety(server, {
    requestTimeoutMs: Math.max(30000, GATEWAY_REQUEST_TIMEOUT_MS + 5000),
});

initRedis({ label: 'gateway' }).catch(() => null);

// Lưới an toàn vòng đời process: SIGINT/SIGTERM, uncaughtException,
// unhandledRejection, clientError, EADDRINUSE. Khi lỗi không cứu được,
// thoát với mã 1 để concurrently/PM2 khởi động lại thay vì treo im lặng.
installProcessGuards({
    service: 'auth-service',
    server,
    onShutdown: async () => {
        await closeRedis();
    },
});