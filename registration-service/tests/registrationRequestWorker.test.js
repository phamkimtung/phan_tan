// registration-service/tests/registrationRequestWorker.test.js
// Kiểm thử offline worker hàng đợi: claim an toàn & backoff retry.
const test = require('node:test');
const assert = require('node:assert/strict');

const { pools } = require('../config/db');
const { claimBatch, nextAttemptDelay } = require('../services/registrationRequestWorker');

test('claimBatch dùng FOR UPDATE SKIP LOCKED và trả đúng tham số BATCH_SIZE', async () => {
    const original = pools.shared;
    let captured = null;
    pools.shared = {
        query: async (sql, params) => {
            captured = { sql, params };
            return { rows: [{ request_id: 'r1', ma_sv: 'SV1', ma_lop: 'LOP1' }] };
        },
    };

    try {
        const rows = await claimBatch();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].request_id, 'r1');
        assert.ok(captured.sql.includes('FOR UPDATE SKIP LOCKED'));
        assert.ok(captured.sql.includes("status = 'PROCESSING'"));
        assert.equal(captured.params.length, 1);
    } finally {
        pools.shared = original;
    }
});

test('backoff tăng dần nhưng có trần 60 giây', () => {
    assert.equal(nextAttemptDelay(1), 1000);
    assert.equal(nextAttemptDelay(2), 2000);
    assert.equal(nextAttemptDelay(5), 16000);
    assert.equal(nextAttemptDelay(20), 60000);
    assert.equal(nextAttemptDelay(0), 1000);
});
