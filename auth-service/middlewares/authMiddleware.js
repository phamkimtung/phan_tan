// middlewares/authMiddleware.js
// Dùng `req.authUser` do resolveAuth (server.js) gán: ưu tiên token theo tab,
// fallback cookie session cho client cũ.

function currentUser(req) {
    return req.authUser || req.session?.user || null;
}

function requireLogin(req, res, next) {
    if (req.authError) {
        return res.status(401).json({
            error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
            code: req.authError,
        });
    }
    const user = currentUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Chưa đăng nhập. Vui lòng đăng nhập để tiếp tục.' });
    }
    req.authUser = user;
    next();
}

function requireAdmin(req, res, next) {
    if (req.authError) {
        return res.status(401).json({
            error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
            code: req.authError,
        });
    }
    const user = currentUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Chưa đăng nhập. Vui lòng đăng nhập.' });
    }
    if (user.vai_tro !== 'ADMIN') {
        return res.status(403).json({ error: 'Không đủ quyền truy cập (yêu cầu quyền ADMIN).' });
    }
    req.authUser = user;
    next();
}

module.exports = {
    requireLogin,
    requireAdmin,
};
