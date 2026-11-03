// controllers/authController.js
const bcrypt = require('bcryptjs');
const { pools } = require('../config/db');

/**
 * Đăng nhập
 * POST /api/login hoặc POST /api/auth/login
 */
async function login(req, res) {
    const { username, password } = req.body || {};
    if (!username || !password) {
        return res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
    }

    try {
        const query = `
            SELECT tk.ma_tk, tk.username, tk.password_hash, tk.vai_tro, tk.trang_thai, tk.ma_sv,
                   sv.ho_ten
            FROM tai_khoan tk
            LEFT JOIN sinh_vien sv ON tk.ma_sv = sv.ma_sv
            WHERE LOWER(tk.username) = LOWER($1)
        `;
        const result = await pools.shared.query(query, [username.trim()]);
        
        if (result.rowCount === 0) {
            return res.status(401).json({ error: 'Tài khoản hoặc mật khẩu không chính xác.' });
        }

        const tk = result.rows[0];
        if (tk.trang_thai === 'LOCKED') {
            return res.status(403).json({ error: 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.' });
        }

        const match = await bcrypt.compare(password, tk.password_hash);
        if (!match) {
            return res.status(401).json({ error: 'Tài khoản hoặc mật khẩu không chính xác.' });
        }

        // Cập nhật last_login
        await pools.shared.query(
            'UPDATE tai_khoan SET last_login = CURRENT_TIMESTAMP WHERE ma_tk = $1',
            [tk.ma_tk]
        );

        // Lưu thông tin vào session
        req.session.user = {
            ma_tk: tk.ma_tk,
            username: tk.username,
            vai_tro: tk.vai_tro,
            ma_sv: tk.ma_sv,
            ho_ten: tk.ho_ten,
        };

        res.json({
            ok: true,
            message: 'Đăng nhập thành công!',
            vai_tro: tk.vai_tro,
            user: req.session.user,
        });
    } catch (err) {
        console.error('[authController.login]', err);
        res.status(500).json({ error: 'Lỗi máy chủ khi xử lý đăng nhập.' });
    }
}

/**
 * Đăng xuất
 * POST /api/logout hoặc POST /api/auth/logout
 */
function logout(req, res) {
    if (req.session) {
        req.session.destroy((err) => {
            if (err) {
                console.error('[authController.logout]', err);
                return res.status(500).json({ error: 'Không thể đăng xuất.' });
            }
            res.clearCookie('connect.sid');
            res.json({ ok: true, message: 'Đăng xuất thành công.' });
        });
    } else {
        res.json({ ok: true, message: 'Đã đăng xuất.' });
    }
}

module.exports = {
    login,
    logout,
};
