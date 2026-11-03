// controllers/userController.js
const { pools } = require('../config/db');

/**
 * Lấy thông tin user hiện tại đang đăng nhập
 * GET /api/me
 */
async function getMe(req, res) {
    try {
        const maTk = req.session.user.ma_tk;
        const query = `
            SELECT tk.ma_tk, tk.username, tk.ma_sv, tk.vai_tro, tk.trang_thai,
                   tk.last_login, tk.created_at,
                   sv.ho_ten, sv.email, sv.so_dien_thoai, sv.ngay_sinh,
                   sv.gioi_tinh, sv.chuyen_nganh, sv.khoa_hoc,
                   k.ma_khoa, k.ten_khoa
            FROM tai_khoan tk
            LEFT JOIN sinh_vien sv ON tk.ma_sv = sv.ma_sv
            LEFT JOIN khoa k ON sv.ma_khoa = k.ma_khoa
            WHERE tk.ma_tk = $1
        `;
        const result = await pools.shared.query(query, [maTk]);
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Không tìm thấy thông tin tài khoản.' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('[userController.getMe]', err);
        res.status(500).json({ error: 'Lỗi máy chủ khi lấy thông tin.' });
    }
}

/**
 * Lấy toàn bộ danh sách tài khoản (cho ADMIN)
 * GET /api/accounts
 */
async function getAccounts(req, res) {
    try {
        const query = `
            SELECT tk.ma_tk, tk.username, tk.ma_sv, tk.vai_tro, tk.trang_thai,
                   tk.last_login, tk.created_at,
                   sv.ho_ten, sv.email, sv.ma_khoa
            FROM tai_khoan tk
            LEFT JOIN sinh_vien sv ON tk.ma_sv = sv.ma_sv
            ORDER BY tk.ma_tk ASC
        `;
        const result = await pools.shared.query(query);
        res.json(result.rows);
    } catch (err) {
        console.error('[userController.getAccounts]', err);
        res.status(500).json({ error: 'Lỗi máy chủ khi lấy danh sách tài khoản.' });
    }
}

/**
 * Lấy danh sách các khoa
 * GET /api/khoa
 */
async function getKhoaList(req, res) {
    try {
        const result = await pools.shared.query(
            'SELECT ma_khoa, ten_khoa FROM khoa WHERE trang_thai = $1 ORDER BY ma_khoa ASC',
            ['ACTIVE']
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[userController.getKhoaList]', err);
        res.status(500).json({ error: 'Lỗi máy chủ khi lấy danh sách khoa.' });
    }
}

module.exports = {
    getMe,
    getAccounts,
    getKhoaList,
};
