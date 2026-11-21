const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config({ path: path.join(__dirname, '../.env') });

const express = require('express');
const { pools } = require('./config/db');
const { initRedis, closeRedis } = require('../shared/redis');
const prerequisiteCache = require('./services/prerequisiteCache');
const {
    checkPrerequisites,
    checkPrerequisitesBatch,
} = require('./services/prerequisiteService');
const {
    installProcessGuards,
    installHttpSafety,
    createErrorHandler,
    createRequestDeadline,
    probeWithTimeout,
} = require('../shared/runtime');
const {
    getGradeStudents,
    getGradeRoster,
    getPrerequisiteCoursesForStudent,
    saveGrade,
} = require('./services/gradeService');

const app = express();
app.use(express.json());
app.use('/api', (req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
        console.info(
            `[evaluate-service] ${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - startedAt}ms`
        );
    });
    next();
});
app.use('/api', createRequestDeadline({
    service: 'evaluate-service',
    timeoutMs: Number(process.env.REQUEST_TIMEOUT_MS || 20000),
}));

function sendServiceError(res, err, routeName) {
    console.error(`[evaluate-service ${routeName}]`, err);
    res.status(err.status || 500).json({
        error: err.status ? err.message : 'Dịch vụ chấm điểm không thể xử lý yêu cầu.',
    });
}

// Liveness: chỉ kiểm tra chính process, không phụ thuộc DB.
app.get('/health/live', (req, res) => {
    res.json({ ok: true, service: 'evaluate-service', uptime: process.uptime() });
});

app.get('/health', async (req, res) => {
    // Dò song song + hạn cứng: một DB treo không được làm health treo theo.
    const probeMs = Math.max(300, Number(process.env.HEALTH_PROBE_TIMEOUT_MS || 1500));
    const entries = await Promise.all(Object.entries(pools).map(async ([name, pool]) => [
        name,
        pool ? await probeWithTimeout(() => pool.query('SELECT 1'), probeMs) : 'not configured',
    ]));
    const databases = Object.fromEntries(entries);

    const healthy = databases.shared === 'ok'
        && databases.cntt !== 'not configured'
        && databases.kt !== 'not configured'
        && databases.ck !== 'not configured'
        && databases.cntt === 'ok'
        && databases.kt === 'ok'
        && databases.ck === 'ok';
    res.status(healthy ? 200 : 503).json({
        service: 'Evaluate Service',
        status: healthy ? 'UP' : 'DEGRADED',
        databases,
        prerequisiteCache: prerequisiteCache.snapshot(),
    });
});

app.get('/api/evaluate/students', async (req, res) => {
    try {
        res.json(await getGradeStudents(pools));
    } catch (err) {
        sendServiceError(res, err, 'GET /api/evaluate/students');
    }
});

app.get('/api/evaluate/students/:ma_sv/prerequisite-courses', async (req, res) => {
    try {
        res.json(await getPrerequisiteCoursesForStudent(pools, req.params.ma_sv));
    } catch (err) {
        sendServiceError(res, err, 'GET /api/evaluate/students/:ma_sv/prerequisite-courses');
    }
});

app.get('/api/evaluate/grades', async (req, res) => {
    try {
        res.json(await getGradeRoster(pools));
    } catch (err) {
        sendServiceError(res, err, 'GET /api/evaluate/grades');
    }
});

app.post('/api/evaluate/grades', async (req, res) => {
    const requestInfo = {
        ma_sv: req.body?.ma_sv || null,
        ma_lop: req.body?.ma_lop || null,
        diem_so: req.body?.diem_so ?? null,
    };
    console.info('[evaluate-service] Nhận yêu cầu cập nhật điểm:', requestInfo);

    try {
        const result = await saveGrade(pools, req.body);
        console.info('[evaluate-service] Cập nhật điểm thành công:', {
            ...requestInfo,
            trang_thai: result.trang_thai,
        });
        res.json(result);
    } catch (err) {
        sendServiceError(res, err, 'POST /api/evaluate/grades');
    }
});

app.post('/api/evaluate/prerequisites/check', async (req, res) => {
    try {
        res.json(await checkPrerequisites(pools.shared, req.body || {}));
    } catch (err) {
        sendServiceError(res, err, 'POST /api/evaluate/prerequisites/check');
    }
});

// Kiểm tra hàng loạt cho UI: một query duy nhất cho tất cả môn đang mở,
// trả về đủ/thiếu điều kiện + lý do để hiển thị trước khi sinh viên bấm.
app.post('/api/evaluate/prerequisites/check-batch', async (req, res) => {
    try {
        res.json(await checkPrerequisitesBatch(pools.shared, req.body || {}));
    } catch (err) {
        sendServiceError(res, err, 'POST /api/evaluate/prerequisites/check-batch');
    }
});

// Lỗi route async / body-parser -> JSON thay vì làm sập process (Express 5
// tự bắt rejection; middleware này là chốt cuối).
app.use(createErrorHandler({ service: 'evaluate-service' }));

const port = process.env.EVALUATE_SERVICE_PORT || 3004;
const server = app.listen(port, () => {
    console.log(`[evaluate-service] Đang chạy tại http://localhost:${port}`);
});

installHttpSafety(server);

// Redis là L2 của cache tiên quyết (không bắt buộc). Nạp sẵn catalog để
// request đầu tiên trong mùa đăng ký không phải chờ Shared DB.
initRedis({ label: 'evaluate' }).catch(() => null);
prerequisiteCache.preload(pools.shared);

installProcessGuards({
    service: 'evaluate-service',
    server,
    onShutdown: async () => {
        await closeRedis();
        await Promise.all(Object.values(pools).filter(Boolean).map(pool => pool.end()));
    },
});
