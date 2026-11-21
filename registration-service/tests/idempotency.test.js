// registration-service/tests/idempotency.test.js
// Kiểm thử offline middleware idempotency (không cần DB/Redis thật).
//   node --test registration-service/tests
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { createIdempotencyMiddleware } = require('../middleware/idempotency');

function createFakePool() {
    const records = new Map();
    return {
        records,
        async query(sql, params = []) {
            if (sql.includes('SELECT status, response, fingerprint')) {
                const [nodeName, key] = params;
                const row = records.get(`${nodeName}:${key}`);
                return { rows: row ? [row] : [] };
            }
            if (sql.includes('INSERT INTO idempotency_record')) {
                const [nodeName, key, fingerprint, status, response] = params;
                const id = `${nodeName}:${key}`;
                if (!records.has(id)) {
                    records.set(id, { status, response: JSON.parse(response), fingerprint });
                }
                return { rows: [] };
            }
            throw new Error('SQL không mong đợi');
        },
    };
}

function mockContext(key, body = { ma_lop: 'LOP1' }) {
    const req = {
        method: 'POST',
        originalUrl: '/api/registration/register',
        headers: { 'x-user-ma-sv': 'SV1', 'x-idempotency-key': key },
        body,
    };
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = {};
    res.status = function setStatus(code) { this.statusCode = code; return this; };
    res.set = function setHeader(name, value) { this.headers[name] = value; return this; };
    res.json = function json(body) { this.body = body; return this; };
    res.send = function send(body) { this.body = body; return this; };
    return { req, res };
}

test('cùng 1 key thì replay response cũ, không chạy controller lại', async () => {
    const pool = createFakePool();
    const middleware = createIdempotencyMiddleware({ pool, nodeName: 'CNTT' });

    let controllerCalls = 0;
    const first = mockContext('key-1');
    await middleware(first.req, first.res, () => { controllerCalls += 1; });
    await first.res.json({ ok: true, ma_gd: 'GD-1' });
    first.res.emit('finish');
    assert.equal(controllerCalls, 1);
    assert.deepEqual(first.res.body, { ok: true, ma_gd: 'GD-1' });

    const second = mockContext('key-1');
    let replayCalls = 0;
    await middleware(second.req, second.res, () => { replayCalls += 1; });
    assert.equal(replayCalls, 0);
    assert.deepEqual(second.res.body, { ok: true, ma_gd: 'GD-1' });
    assert.equal(second.res.headers['X-Idempotent-Replay'], 'true');
});

test('cùng key nhưng body khác thì trả 409 IDEMPOTENCY_CONFLICT', async () => {
    const pool = createFakePool();
    const middleware = createIdempotencyMiddleware({ pool, nodeName: 'CNTT' });

    const first = mockContext('key-2', { ma_lop: 'LOP1' });
    await middleware(first.req, first.res, () => {});
    await first.res.json({ ok: true });
    first.res.emit('finish');

    const second = mockContext('key-2', { ma_lop: 'LOP2' });
    await middleware(second.req, second.res, () => {
        throw new Error('Không được chạy controller');
    });
    assert.equal(second.res.statusCode, 409);
    assert.equal(second.res.body.code, 'IDEMPOTENCY_CONFLICT');
});

test('không có key thì đi thẳng vào controller', async () => {
    const pool = createFakePool();
    const middleware = createIdempotencyMiddleware({ pool, nodeName: 'CNTT' });
    const { req, res } = mockContext('');
    req.headers = { 'x-user-ma-sv': 'SV1' };

    let calls = 0;
    await middleware(req, res, () => { calls += 1; });
    assert.equal(calls, 1);
    assert.equal(pool.records.size, 0);
});
