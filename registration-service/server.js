// registration-service/server.js
const fs = require('fs');
const path = require('path');

// Tự động tìm nạp node_modules từ auth-service nếu chưa cài riêng
const candidateModules = [
    path.join(__dirname, 'node_modules'),
    path.join(__dirname, '../auth-service/node_modules'),
    path.join(__dirname, '../../node_modules'),
];
for (const p of candidateModules) {
    if (fs.existsSync(p)) module.paths.push(p);
}

const dotenv = require('dotenv');

// Tải biến môi trường
const envCandidates = [
    path.join(__dirname, '.env'),
    path.join(__dirname, '../auth-service/.env'),
    path.join(__dirname, '../../.env'),
];
for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath });
        break;
    }
}

const express = require('express');
const { pools } = require('./config/db');
const registrationRoutes = require('./routes/registrationRoutes');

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

    res.json({
        service: 'Course Registration Microservice',
        status: 'UP',
        port: process.env.PORT || 3001,
        databases: dbStatus,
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
            'POST /api/registration/register',
            'GET  /api/registration/my-classes',
            'POST /api/registration/cancel'
        ]
    });
});

// ====== KHỞI CHẠY SERVER ======
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`🚀 REGISTRATION MICROSERVICE đang chạy tại:`);
    console.log(`👉 http://localhost:${PORT}`);
    console.log(`   Health Check: http://localhost:${PORT}/health`);
    console.log(`=======================================================`);
});

module.exports = app;
