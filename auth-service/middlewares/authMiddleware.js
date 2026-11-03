// middlewares/authMiddleware.js

function requireLogin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ error: 'Chưa đăng nhập. Vui lòng đăng nhập để tiếp tục.' });
    }
    next();
}

function requireAdmin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ error: 'Chưa đăng nhập. Vui lòng đăng nhập.' });
    }
    if (req.session.user.vai_tro !== 'ADMIN') {
        return res.status(403).json({ error: 'Không đủ quyền truy cập (yêu cầu quyền ADMIN).' });
    }
    next();
}

module.exports = {
    requireLogin,
    requireAdmin,
};
