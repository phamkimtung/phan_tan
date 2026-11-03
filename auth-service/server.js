// server.js
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

// ====== TẢI BIẾN MÔI TRƯỜNG (.env) ======
const envCandidates = [
    path.join(__dirname, '.env'),
    path.join(__dirname, '../../.env'),
    path.join(__dirname, '../.env'),
];
for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath });
        break;
    }
}

if (!process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = 'phan_tan_default_session_secret_2026';
}

const express = require('express');
const session = require('express-session');
const { pools } = require('./config/db');

// Import routes
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');

const app = express();

// ====== MIDDLEWARES ======
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Phục vụ thư mục static frontend (frontend/)
const publicPath = fs.existsSync(path.join(__dirname, '../../frontend'))
    ? path.join(__dirname, '../../frontend')
    : path.join(__dirname, '../frontend');
app.use(express.static(publicPath));

// Session cookie
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000, // 1 ngày
    },
}));

// ====== ĐIỀU HƯỚNG TRANG CHỦ ======
app.get('/', (req, res) => {
    if (req.session && req.session.user) {
        return res.redirect('/dashboard.html');
    }
    res.redirect('/login.html');
});

// ====== ĐĂNG KÝ CÁC ROUTE API ======
// Hỗ trợ cả tiền tố /api và /api/auth, /api/users
app.use('/api', authRoutes);
app.use('/api/auth', authRoutes);

app.use('/api', userRoutes);
app.use('/api/users', userRoutes);

// ====== REVERSE PROXY TỚI REGISTRATION MICROSERVICE (PORT 3001) ======
const REGISTRATION_SERVICE_URL = process.env.REGISTRATION_SERVICE_URL || 'http://localhost:3001';

app.use('/api/registration', async (req, res) => {
    try {
        const targetUrl = `${REGISTRATION_SERVICE_URL}/api/registration${req.url}`;
        const headers = {
            'Content-Type': 'application/json',
        };

        // Chuyển tiếp ngữ cảnh phiên đăng nhập qua Header sang Microservice
        if (req.session && req.session.user) {
            if (req.session.user.ma_sv) headers['x-user-ma-sv'] = req.session.user.ma_sv;
            if (req.session.user.vai_tro) headers['x-user-role'] = req.session.user.vai_tro;
            if (req.session.user.ma_tk) headers['x-user-id'] = String(req.session.user.ma_tk);
        }

        const fetchOptions = {
            method: req.method,
            headers,
        };

        if (req.method !== 'GET' && req.method !== 'HEAD' && Object.keys(req.body || {}).length > 0) {
            fetchOptions.body = JSON.stringify(req.body);
        }

        const microRes = await fetch(targetUrl, fetchOptions);
        const data = await microRes.json().catch(() => ({}));
        return res.status(microRes.status).json(data);
    } catch (err) {
        console.error('[Gateway -> RegistrationService Error]', err.message);
        return res.status(503).json({
            error: 'Không thể kết nối tới Registration Microservice (port 3001). Vui lòng khởi động service này trước.',
            detail: err.message
        });
    }
});

// ====== HEALTH CHECK 4 DATABASE ======
app.get('/api/health', async (req, res) => {
    const out = {};
    for (const [name, pool] of Object.entries(pools)) {
        if (!pool) {
            out[name] = 'not configured';
            continue;
        }
        try {
            await pool.query('SELECT 1');
            out[name] = 'ok';
        } catch (e) {
            out[name] = 'fail: ' + e.message;
        }
    }
    res.json(out);
});

// ====== KHỞI CHẠY SERVER ======
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server đang chạy tại: http://localhost:${PORT}`);
    console.log(`📁 Static files từ: ${publicPath}`);
    console.log(`🔗 Shared DB: ${process.env.SHARED_DB_URL ? process.env.SHARED_DB_URL.split('@')[1]?.split('/')[0] : 'chưa cấu hình'}`);
});
