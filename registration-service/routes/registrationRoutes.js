// registration-service/routes/registrationRoutes.js
const express = require('express');
const router = express.Router();
const c = require('../controllers/registrationController');

// Map đúng tên hàm trong controller (không có getClasses/getCourses/...)
router.get('/classes', c.getInternalClasses);
router.get('/classes/:ma_lop', c.getInternalClass);
router.get('/my-classes', c.getInternalMyClasses);
router.post('/register', c.internalRegister);
router.post('/confirm-batch', c.internalConfirmBatch);
router.post('/cancel', c.internalCancel);

// KHÔNG có /periods và /courses ở node — đó là endpoint của Shared DB
// (gateway tự query Shared DB, không qua node)

module.exports = router;