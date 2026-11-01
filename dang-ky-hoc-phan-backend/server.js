// server.js
require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const path = require('path');

const app = express();

// ====== KẾT NỐI 4 CSDL (dùng dần cho các bước sau) ======
const pgOpts = { ssl: { rejectUnauthorized: false } };
const pools = {
    shared: new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts }),
    cntt: new Pool({ connectionString: process.env.NODE_CNTT_URL, ...pgOpts }),
    kt: new Pool({ connectionString: process.env.NODE_KT_URL, ...pgOpts }),
    ck: new Pool({ connectionString: process.env.NODE_CK_URL, ...pgOpts }),
};
// map mã khoa → pool node
const nodePoolByKhoa = { CNTT: pools.cntt, KT: pools.kt, CK: pools.ck };

// ====== MIDDLEWARE ======
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, maxAge: 24 * 60 * 60 * 1000 },
}));

// ====== AUTH MIDDLEWARE ======
function requireLogin(req, res, next) {
    if (!req.session.user) return res.status(401).json({ error: 'Chưa đăng nhập' });
    next();
}
function requireAdmin(req, res, next) {
    if (!req.session.user) return res.status(401).json({ error: 'Chưa đăng nhập' });
    if (req.session.user.vai_tro !== 'ADMIN') return res.status(403).json({ error: 'Không đủ quyền' });
    next();
}

// ====== ROUTE CHUYỂN HƯỚNG ======
app.get('/', (req, res) => {
    if (req.session.user) return res.redirect('/dashboard.html');
    res.redirect('/login.html');
});

// ====== LOGIN / LOGOUT ======
app.post('/api/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Thiếu thông tin' });

    try {
        const r = await pools.shared.query(
            'SELECT ma_tk, username, password_hash, vai_tro, trang_thai FROM tai_khoan WHERE username=$1',
            [username]
        );
        if (r.rowCount === 0) return res.status(401).json({ error: 'Sai tài khoản hoặc mật khẩu' });

        const tk = r.rows[0];
        if (tk.trang_thai === 'LOCKED') return res.status(403).json({ error: 'Tài khoản đã bị khóa' });

        const ok = await bcrypt.compare(password, tk.password_hash);
        if (!ok) return res.status(401).json({ error: 'Sai tài khoản hoặc mật khẩu' });

        await pools.shared.query(
            'UPDATE tai_khoan SET last_login = CURRENT_TIMESTAMP WHERE ma_tk=$1',
            [tk.ma_tk]
        );

        req.session.user = { ma_tk: tk.ma_tk, username: tk.username, vai_tro: tk.vai_tro };
        res.json({ ok: true, vai_tro: tk.vai_tro });
    } catch (e) {
        console.error('[login]', e);
        res.status(500).json({ error: 'Lỗi máy chủ' });
    }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
});

// ====== LẤY THÔNG TIN BẢN THÂN ======
app.get('/api/me', requireLogin, async (req, res) => {
    const r = await pools.shared.query(
        `SELECT ma_tk, username, ma_sv, vai_tro, trang_thai, last_login, created_at
     FROM tai_khoan WHERE ma_tk=$1`,
        [req.session.user.ma_tk]
    );
    res.json(r.rows[0]);
});

// ====== ADMIN XEM TOÀN BỘ BẢNG tai_khoan ======
app.get('/api/accounts', requireAdmin, async (req, res) => {
    const r = await pools.shared.query(
        `SELECT ma_tk, username, ma_sv, vai_tro, trang_thai, last_login, created_at
     FROM tai_khoan ORDER BY ma_tk`
    );
    res.json(r.rows);
});

// ====== (CHUẨN BỊ) HEALTH CHECK 4 DB ======
app.get('/api/health', async (req, res) => {
    const out = {};
    for (const [name, pool] of Object.entries(pools)) {
        try { await pool.query('SELECT 1'); out[name] = 'ok'; }
        catch (e) { out[name] = 'fail: ' + e.message; }
    }
    res.json(out);
});

// ====== START ======
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server: http://localhost:${PORT}`);
    console.log(`   Shared DB: ${process.env.SHARED_DB_URL?.split('@')[1]?.split('/')[0] || '?'}`);
    console.log(`   Node CNTT: ${process.env.NODE_CNTT_URL?.split('@')[1]?.split('/')[0] || '?'}`);
    console.log(`   Node KT:   ${process.env.NODE_KT_URL?.split('@')[1]?.split('/')[0] || '?'}`);
    console.log(`   Node CK:   ${process.env.NODE_CK_URL?.split('@')[1]?.split('/')[0] || '?'}`);
});