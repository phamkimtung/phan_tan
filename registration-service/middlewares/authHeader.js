// registration-service/middlewares/authHeader.js

/**
 * Middleware trích xuất thông tin người dùng từ Header (do API Gateway chuyển tiếp)
 * hoặc từ Session/Body trong môi trường dev
 */
function extractUser(req, res, next) {
    const maSv = req.headers['x-user-ma-sv'] || req.query.ma_sv || req.body?.ma_sv || (req.session?.user?.ma_sv);
    const role = req.headers['x-user-role'] || (req.session?.user?.vai_tro) || 'SINH_VIEN';
    const userId = req.headers['x-user-id'] || (req.session?.user?.ma_tk);

    req.user = {
        ma_sv: maSv,
        vai_tro: role,
        ma_tk: userId,
    };

    next();
}

/**
 * Bắt buộc phải có mã sinh viên để thực hiện thao tác
 */
function requireStudent(req, res, next) {
    if (!req.user || !req.user.ma_sv) {
        return res.status(401).json({
            error: 'Không xác định được danh tính sinh viên. Vui lòng đăng nhập tài khoản sinh viên.'
        });
    }
    next();
}

module.exports = {
    extractUser,
    requireStudent,
};
