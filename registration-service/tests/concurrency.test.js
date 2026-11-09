// registration-service/tests/concurrency.test.js
// Kiểm thử offline (không cần DB/Redis) cho cơ chế retry deadlock.
//   node --test registration-service/tests
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    withTransactionRetry,
    isRetryableConflict,
} = require('../lib/concurrency');

function makeError(code) {
    const err = new Error(code);
    err.code = code;
    return err;
}

test('nhận diện đúng lỗi có thể retry', () => {
    assert.equal(isRetryableConflict(makeError('40P01')), true); // deadlock
    assert.equal(isRetryableConflict(makeError('40001')), true); // serialization
    assert.equal(isRetryableConflict(makeError('55P03')), true); // lock timeout
    assert.equal(isRetryableConflict(makeError('57014')), false); // statement timeout
    assert.equal(isRetryableConflict(makeError('23505')), false); // unique violation
    assert.equal(isRetryableConflict(null), false);
});

test('retry deadlock rồi thành công', async () => {
    let calls = 0;
    const result = await withTransactionRetry(async () => {
        calls += 1;
        if (calls < 3) throw makeError('40P01');
        return 'ok';
    }, { maxAttempts: 3 });

    assert.equal(result, 'ok');
    assert.equal(calls, 3);
});

test('không retry lỗi không liên quan tranh chấp', async () => {
    let calls = 0;
    await assert.rejects(
        withTransactionRetry(async () => {
            calls += 1;
            throw makeError('23505');
        }, { maxAttempts: 5 }),
        /23505/,
    );
    assert.equal(calls, 1);
});

test('dừng sau maxAttempts và ném lỗi cuối', async () => {
    let calls = 0;
    await assert.rejects(
        withTransactionRetry(async () => {
            calls += 1;
            throw makeError('40P01');
        }, { maxAttempts: 4 }),
        /40P01/,
    );
    assert.equal(calls, 4);
});

test('có gọi onRetry với số lần đúng', async () => {
    const attempts = [];
    let calls = 0;
    await withTransactionRetry(async () => {
        calls += 1;
        if (calls < 2) throw makeError('40001');
        return true;
    }, { maxAttempts: 3, onRetry: (_err, attempt) => attempts.push(attempt) });

    assert.deepEqual(attempts, [1]);
});
