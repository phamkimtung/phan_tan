// registration-service/routes/registrationRoutes.js
const express = require('express');
const router = express.Router();
const registrationController = require('../controllers/registrationController');
const { extractUser, requireStudent } = require('../middlewares/authHeader');

// Áp dụng middleware trích xuất user cho tất cả route
router.use(extractUser);

// 1. Danh sách đợt đăng ký
router.get('/periods', registrationController.getRegistrationPeriods);

// 2. Danh mục môn học mở
router.get('/courses', registrationController.getCourses);

// 3. Danh sách lớp học phần
router.get('/classes', registrationController.getClasses);

// 4. Đăng ký học phần (cần mã SV)
router.post('/register', requireStudent, registrationController.registerCourse);

// 5. Danh sách lớp học phần của sinh viên đã đăng ký
router.get('/my-classes', requireStudent, registrationController.getMyClasses);

// 6. Hủy đăng ký học phần (cần mã SV)
router.post('/cancel', requireStudent, registrationController.cancelRegistration);

module.exports = router;
