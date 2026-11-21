// registration-service/server.js
const fs = require('fs');
const path = require('path');

// Tự động tìm nạp node_modules từ auth-service nếu chưa cài riêng
const candidateModules = [
    path.join(__dirname, 'node_modules'),
    path.join(__dirname, '../auth-service/node_modules'),
    path.join(__dirname, '../node_modules'),
];
for (const p of candidateModules) {
    if (fs.existsSync(p)) module.paths.push(p);
}

const dotenv = require('dotenv');

// Tải biến môi trường: ưu tiên .env ở thư mục gốc dự án.
// (__dirname = registration-service, nên thư mục gốc là '../')
// Không override biến do npm/cross-env truyền vào (NODE_NAME, PORT...).
const rootEnvPath = path.join(__dirname, '../.env');
const serviceEnvPath = path.join(__dirname, '.env');
if (fs.existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath });
}
if (fs.existsSync(serviceEnvPath)) {
    dotenv.config({ path: serviceEnvPath, override: true });
}

const express = require('express');
const { pool, pools } = require('./config/db');
const registrationRoutes = require('./routes/registrationRoutes');
const { createIdempotencyMiddleware } = require('./middleware/idempotency');
const { isKafkaEnabled, topicForNode, disconnectProducer } = require('./config/kafka');
const { startOutboxPublisher, stopOutboxPublisher } = require('./services/outboxPublisher');
// Worker hàng đợi chạy trong process node CHỈ KHI bật riêng flag leader.
// Mặc định tắt để tránh chạy trùng với worker chuyên trách (start:reg-queue).
const {
    startRegistrationRequestWorker,
    stopRegistrationRequestWorker,
} = require('./services/registrationRequestWorker');
const { startSlotReconciler, stopSlotReconciler } = require('./services/slotReconciler');
const { startHoldExpiry, stopHoldExpiry } = require('./services/holdExpiry');
const { holdTtlMinutes } = require('./lib/holdPolicy');
const { initRedis, closeRedis, redisInfo } = require('../shared/redis');
const {
    installProcessGuards,
    installHttpSafety,
    createErrorHandler,
    createRequestDeadline,
    probeWithTimeout,
    asyncHandler,
} = require('../shared/runtime');

const app = express();

// ====== MIDDLEWARES ======
// CORS middleware độc lập không cần thư viện ngoài
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-user-ma-sv, x-user-role, x-user-id, x-idempotency-key');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(createRequestDeadline({
    service: `registration/${process.env.NODE_NAME || 'CNTT'}`,
    timeoutMs: Number(process.env.REQUEST_TIMEOUT_MS || 20000),
}));

// ====== LOGGING REQUEST ======
app.use((req, res, next) => {
    console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
    next();
});

// ====== HEALTH CHECK ======
// Liveness: chỉ kiểm tra process, dùng cho load balancer/supervisor.
// Không phụ thuộc DB/Redis để một node chậm không bị "giết" oan.
app.get('/health/live', (req, res) => {
    res.json({
        ok: true,
        service: 'registration-service',
        node: (process.env.NODE_NAME || 'CNTT').toUpperCase(),
        uptime: process.uptime(),
    });
});

// Readiness cho LB của cụm node: chỉ probe DB của CHÍNH node này.
// (/health dò tất cả pool, nên một khoa khác hỏng có thể làm loại nhầm instance.)
app.get('/health/ready', asyncHandler(async (req, res) => {
    const own = (process.env.NODE_NAME || 'CNTT').toUpperCase();
    const probeMs = Math.max(300, Number(process.env.HEALTH_PROBE_TIMEOUT_MS || 1500));
    const db = pool ? await probeWithTimeout(() => pool.query('SELECT 1'), probeMs) : 'not configured';
    const ok = db === 'ok';
    res.status(ok ? 200 : 503).json({ ok, service: 'registration-service', node: own, db });
}));

app.get('/health', asyncHandler(async (req, res) => {
    // Dò song song + hạn cứng: DB treo không được làm health treo theo.
    const probeMs = Math.max(300, Number(process.env.HEALTH_PROBE_TIMEOUT_MS || 1500));
    const entries = await Promise.all(Object.entries(pools).map(async ([name, pool]) => [
        name,
        pool ? await probeWithTimeout(() => pool.query('SELECT 1'), probeMs) : 'not configured',
    ]));
    const dbStatus = Object.fromEntries(entries);

    let outboxPending = null;
    const nodePool = pools[(process.env.NODE_NAME || 'CNTT').toLowerCase()];
    if (nodePool) {
        const probeResult = await probeWithTimeout(async () => {
            const result = await nodePool.query(
                `SELECT COUNT(*)::int AS pending FROM outbox_event WHERE trang_thai = 'PENDING'`
            );
            outboxPending = result.rows[0].pending;
        }, probeMs);
        if (probeResult !== 'ok') outboxPending = probeResult;
    }

    res.json({
        service: 'Course Registration Microservice',
        status: 'UP',
        port: process.env.PORT || 3001,
        node: (process.env.NODE_NAME || 'CNTT').toUpperCase(),
        databases: dbStatus,
        kafka: {
            enabled: isKafkaEnabled(),
            topic: topicForNode(process.env.NODE_NAME || 'CNTT'),
        },
        redis: redisInfo(),
        outboxPending,
        holdExpiry: {
            ttlMinutes: holdTtlMinutes(),
            sweepIntervalMs: Math.max(1000, Number(process.env.HOLD_EXPIRY_SWEEP_INTERVAL_MS || 15000)),
            enabled: String(process.env.HOLD_EXPIRY_ENABLED || 'true').toLowerCase() !== 'false',
        },
        timestamp: new Date().toISOString(),
    });
}));

// ====== ROUTES ======
// Idempotency phải đứng TRƯỚC router để replay response cũ khi Gateway retry
// POST sang node phụ sau timeout/5xx. Dùng chung Node DB với standby.
app.use('/api/registration', createIdempotencyMiddleware({
    pool,
    nodeName: (process.env.NODE_NAME || 'CNTT').toUpperCase(),
}));
app.use('/api/registration', registrationRoutes);

// Phục vụ root
app.get('/', (req, res) => {
    res.json({
        service: 'Course Registration Microservice',
        version: '1.0.0',
        endpoints: [
            'GET  /health',
            'GET  /api/registration/periods',
            'GET  /api/registration/courses',
            'GET  /api/registration/classes',
            'GET  /api/registration/classes/:ma_lop',
            'POST /api/registration/register',
            'GET  /api/registration/my-classes',
            'POST /api/registration/cancel'
        ]
    });
});

// ====== KHỞI CHẠY SERVER ======
// Lỗi route (kể cả async trên Express 4 đã được asyncHandler bọc) và lỗi
// body-parser -> JSON, không làm sập process.
app.use(createErrorHandler({ service: `registration/${process.env.NODE_NAME || 'CNTT'}` }));

const PORT = process.env.PORT || 3001;
const server = app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`🚀 REGISTRATION MICROSERVICE đang chạy tại:`);
    console.log(`👉 http://localhost:${PORT}`);
    console.log(`   Health Check: http://localhost:${PORT}/health`);
    console.log(`=======================================================`);
    startOutboxPublisher();
    startRegistrationRequestWorker();

    // Redis: tăng tốc + chống oversell. Nếu không kết nối được, hệ thống
    // vẫn chạy bình thường với DB là chốt chặn cuối.
    initRedis({ label: `registration/${process.env.NODE_NAME || 'CNTT'}` })
        .catch(() => null)
        .finally(() => {
            startSlotReconciler();
            // Dọn hold PENDING quá hạn (mặc định 5 phút) + phát outbox CANCELLED.
            startHoldExpiry();
        });
});

installHttpSafety(server);
installProcessGuards({
    service: `registration/${process.env.NODE_NAME || 'CNTT'}`,
    server,
    onShutdown: async () => {
        stopSlotReconciler();
        await Promise.allSettled([
            stopHoldExpiry(),
            stopOutboxPublisher(),
            stopRegistrationRequestWorker(),
            disconnectProducer(),
            closeRedis(),
        ]);
    },
});

module.exports = app;
