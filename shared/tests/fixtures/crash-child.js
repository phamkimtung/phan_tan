// shared/tests/fixtures/crash-child.js
// Process con dùng để kiểm thử lưới an toàn vòng đời (process guards).
//
//   node crash-child.js uncaught   -> ném exception không bắt được, phải exit 1
//   node crash-child.js rejection  -> Promise reject không ai await, phải exit 1
//   node crash-child.js graceful   -> gọi shutdown('test'), phải exit 0
//
// In log ra stderr để test kiểm tra nội dung.
const { installProcessGuards } = require('../../runtime');

installProcessGuards({
    service: 'crash-test',
    shutdownTimeoutMs: 1500,
});

const mode = process.argv[2];

if (mode === 'uncaught') {
    setTimeout(() => {
        throw new Error('boom-uncaught');
    }, 10);
} else if (mode === 'rejection') {
    Promise.reject(new Error('boom-rejection'));
} else if (mode === 'graceful') {
    // Không có tài nguyên thật; chỉ kiểm tra đường thoát 0.
    setTimeout(() => {
        process.emit('SIGTERM');
    }, 10);
} else {
    console.error('unknown mode');
    process.exit(2);
}
