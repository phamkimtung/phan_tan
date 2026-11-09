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
const { pools } = require('./config/db');
const registrationRoutes = require('./routes/registrationRoutes');
const { isKafkaEnabled, topicForNode, disconnectProducer } = require('./config/kafka');
const { startOutboxPublisher, stopOutboxPublisher } = require('./services/outboxPublisher');
const { startSlotReconciler, stopSlotReconciler } = require('./services/slotReconciler');
const { initRedis, closeRedis, redisInfo } = require('../shared/redis');

const app = express();

// ====== MIDDLEWARES ======
// CORS middleware độc lập không cần thư viện ngoài
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-user-ma-sv, x-user-role, x-user-id');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ====== LOGGING REQUEST ======
app.use((req, res, next) => {
    console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
    next();
});

// ====== HEALTH CHECK ======
app.get('/health', async (req, res) => {
    const dbStatus = {};
    for (const [name, pool] of Object.entries(pools)) {
        if (!pool) {
            dbStatus[name] = 'not configured';
            continue;
        }
        try {
            await pool.query('SELECT 1');
            dbStatus[name] = 'ok';
        } catch (e) {
            dbStatus[name] = 'fail: ' + e.message;
        }
    }

    let outboxPending = null;
    const nodePool = pools[(process.env.NODE_NAME || 'CNTT').toLowerCase()];
    if (nodePool) {
        try {
            const result = await nodePool.query(
                `SELECT COUNT(*)::int AS pending FROM outbox_event WHERE trang_thai = 'PENDING'`
            );
            outboxPending = result.rows[0].pending;
        } catch (e) {
            outboxPending = `fail: ${e.message}`;
        }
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
        timestamp: new Date().toISOString(),
    });
});

// ====== ROUTES ======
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
const PORT = process.env.PORT || 3001;
const server = app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`🚀 REGISTRATION MICROSERVICE đang chạy tại:`);
    console.log(`👉 http://localhost:${PORT}`);
    console.log(`   Health Check: http://localhost:${PORT}/health`);
    console.log(`=======================================================`);
    startOutboxPublisher();

    // Redis: tăng tốc + chống oversell. Nếu không kết nối được, hệ thống
    // vẫn chạy bình thường với DB là chốt chặn cuối.
    initRedis({ label: `registration/${process.env.NODE_NAME || 'CNTT'}` })
        .catch(() => null)
        .finally(() => startSlotReconciler());
});

async function shutdown(signal) {
    console.log(`\n[${signal}] Đang dừng node ${process.env.NODE_NAME || 'CNTT'}...`);
    server.close();
    stopSlotReconciler();
    await stopOutboxPublisher();
    await disconnectProducer();
    await closeRedis();
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
