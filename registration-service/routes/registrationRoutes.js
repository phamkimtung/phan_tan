// registration-service/routes/registrationRoutes.js
const express = require('express');
const router = express.Router();
const c = require('../controllers/registrationController');
const { asyncHandler } = require('../../shared/runtime');

// Express 4 KHÔNG tự bắt Promise bị reject. Bọc asyncHandler để lỗi trong
// controller đi tới middleware lỗi (JSON 500) thay vì thành
// unhandledRejection -> process chết.
// Map đúng tên hàm trong controller (không có getClasses/getCourses/...)
router.get('/classes', asyncHandler(c.getInternalClasses));
router.get('/classes/:ma_lop', asyncHandler(c.getInternalClass));
router.get('/my-classes', asyncHandler(c.getInternalMyClasses));
router.post('/register', asyncHandler(c.internalRegister));
router.post('/confirm-batch', asyncHandler(c.internalConfirmBatch));
router.post('/cancel', asyncHandler(c.internalCancel));

// KHÔNG có /periods và /courses ở node — đó là endpoint của Shared DB
// (gateway tự query Shared DB, không qua node)

module.exports = router;
