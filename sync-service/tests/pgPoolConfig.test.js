// sync-service/tests/pgPoolConfig.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolvePoolMax } = require('../config/db');

test('Sync pool mặc định là 5 khi không cấu hình gì', () => {
    assert.equal(resolvePoolMax({}), 5);
});

test('PG_POOL_MAX chung được dùng khi thiếu PG_POOL_MAX_SYNC', () => {
    assert.equal(resolvePoolMax({ PG_POOL_MAX: '10' }), 10);
});

test('PG_POOL_MAX_SYNC được ưu tiên hơn PG_POOL_MAX chung', () => {
    assert.equal(resolvePoolMax({ PG_POOL_MAX: '10', PG_POOL_MAX_SYNC: '6' }), 6);
});

test('Giá trị không hợp lệ/quá nhỏ quay về 5', () => {
    assert.equal(resolvePoolMax({ PG_POOL_MAX_SYNC: 'abc' }), 5);
    assert.equal(resolvePoolMax({ PG_POOL_MAX_SYNC: '0' }), 5);
    assert.equal(resolvePoolMax({ PG_POOL_MAX_SYNC: '-3' }), 5);
});
