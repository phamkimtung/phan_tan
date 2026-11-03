// routes/users.js
const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { requireLogin, requireAdmin } = require('../middlewares/authMiddleware');

// Lấy thông tin tài khoản hiện tại (yêu cầu đăng nhập)
router.get('/me', requireLogin, userController.getMe);

// Quản trị viên xem toàn bộ danh sách tài khoản
router.get('/accounts', requireAdmin, userController.getAccounts);

// Lấy danh mục khoa
router.get('/khoa', userController.getKhoaList);

module.exports = router;
