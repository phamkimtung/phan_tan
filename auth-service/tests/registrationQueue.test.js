// auth-service/tests/registrationQueue.test.js
// Kiểm thử offline phần xếp hàng yêu cầu đăng ký (không cần DB/Kafka thật).
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    enqueueRegistrationRequest,
    getRegistrationRequest,
    isQueueableWriteError,
} = require('../lib/registrationQueue');

test('chỉ xếp hàng lỗi hạ tầng / quá tải, không xếp lỗi nghiệp vụ 4xx', () => {
    assert.equal(isQueueableWriteError({ code: 'SERVICE_BUSY' }), true);
    assert.equal(isQueueableWriteError({ code: 'UPSTREAM_TIMEOUT', status: 504 }), true);
    assert.equal(isQueueableWriteError({ status: 503 }), true);
    assert.equal(isQueueableWriteError({ status: 409, code: 'CLASS_FULL' }), false);
    assert.equal(isQueueableWriteError({ status: 400 }), false);
    assert.equal(isQueueableWriteError(null), false);
});

test('enqueue dùng khóa idempotency, trả về requestId và không gửi Kafka khi chưa cấu hình', async () => {
    const calls = [];
    const pool = {
        query: async (sql, params) => {
            calls.push({ sql, params });
            if (sql.includes('INSERT INTO registration_request')) return { rowCount: 1 };
            return { rows: [{ request_id: 'req-1', status: 'QUEUED' }] };
        },
    };

    const result = await enqueueRegistrationRequest(pool, {
        idempotencyKey: 'idem-123',
        maSv: 'SV1',
        maLop: 'LOP1',
        maKhoa: 'CNTT',
        hocKy: 'HK1',
        namHoc: '2026-2027',
    });

    assert.deepEqual(result, { requestId: 'req-1', status: 'QUEUED' });
    assert.equal(calls.length, 2);
    assert.ok(calls[0].sql.includes('ON CONFLICT (idempotency_key) DO NOTHING'));
    assert.equal(calls[0].params[1], 'idem-123');
    assert.equal(calls[0].params[4], 'CNTT');
    assert.equal(calls[1].params[0], 'idem-123');
});

test('enqueue chặn thiếu tham số thay vì ghi bản ghi rác', async () => {
    await assert.rejects(
        () => enqueueRegistrationRequest({}, { idempotencyKey: 'x', maSv: 'SV1' }),
        /Thiếu idempotencyKey\/maSv\/maLop/
    );
});

test('tra cứu trạng thái luôn kèm ma_sv để không lộ yêu cầu của sinh viên khác', async () => {
    let captured = null;
    const pool = {
        query: async (sql, params) => {
            captured = { sql, params };
            return { rows: [] };
        },
    };

    const row = await getRegistrationRequest(pool, 'req-1', 'SV1');
    assert.equal(row, null);
    assert.deepEqual(captured.params, ['req-1', 'SV1']);
    assert.ok(captured.sql.includes('ma_sv = $2'));
});
