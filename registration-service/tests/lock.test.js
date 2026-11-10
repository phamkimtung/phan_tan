// registration-service/tests/lock.test.js
// Kiểm thử offline cho shared/lock.js khi Redis chưa sẵn sàng.
//   node --test registration-service/tests
const test = require('node:test');
const assert = require('node:assert/strict');

const { acquireLock, withLock } = require('../../shared/lock');

test('acquireLock fail-open khi Redis chưa sẵn sàng', async () => {
    const handle = await acquireLock('lock:test:offline', { ttlMs: 1000, waitMs: 50 });
    assert.ok(handle);
    assert.equal(handle.degraded, true);
    await handle.release();
});

test('withLock vẫn chạy fn khi Redis chưa sẵn sàng', async () => {
    let called = 0;
    const result = await withLock('lock:test:offline', async () => {
        called += 1;
        return 'ok';
    }, { ttlMs: 1000, waitMs: 50 });

    assert.equal(result, 'ok');
    assert.equal(called, 1);
});
