// shared/tests/runtime.test.js
// Kiểm thử lớp bảo vệ process + middleware lỗi dùng chung.
//   npm run test:runtime
//   npm run verify:crash
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

const {
    asyncHandler,
    createErrorHandler,
    createRequestDeadline,
    probeWithTimeout,
    installHttpSafety,
} = require('../runtime');

function runChild(mode) {
    const fixture = path.join(__dirname, 'fixtures', 'crash-child.js');
    return new Promise(resolve => {
        const child = spawn(process.execPath, [fixture, mode], {
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stderr = '';
        let stdout = '';
        child.stderr.on('data', chunk => { stderr += chunk.toString(); });
        child.stdout.on('data', chunk => { stdout += chunk.toString(); });
        const timer = setTimeout(() => {
            child.kill('SIGKILL');
        }, 5000);
        child.on('exit', (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, stderr, stdout });
        });
    });
}

test('asyncHandler: lỗi async được chuyển cho next()', async () => {
    const boom = new Error('boom');
    let received = null;
    const handler = asyncHandler(async () => {
        throw boom;
    });
    await handler({}, {}, err => { received = err; });
    assert.equal(received, boom);
});

test('asyncHandler: handler thành công không gọi next(err)', async () => {
    let called = false;
    const handler = asyncHandler(async (req, res) => {
        res.ok = true;
    });
    const res = {};
    await handler({}, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.ok, true);
});

function makeRes() {
    return {
        statusCode: 200,
        headersSent: false,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
}

test('errorHandler: JSON hỏng trả 400 INVALID_JSON', () => {
    const handler = createErrorHandler({ service: 'test' });
    const err = Object.assign(new Error('invalid json'), { type: 'entity.parse.failed' });
    const res = makeRes();
    handler(err, { method: 'POST', originalUrl: '/x' }, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'INVALID_JSON');
});

test('errorHandler: lỗi 500 không lộ stack/SQL', () => {
    const handler = createErrorHandler({ service: 'test', exposeError: false });
    const res = makeRes();
    handler(new Error('relation "secret" does not exist'), { method: 'GET', originalUrl: '/x' }, res, () => {});
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'Dịch vụ tạm thời không xử lý được yêu cầu.');
    assert.equal(res.body.code, 'INTERNAL_ERROR');
});

test('errorHandler: lỗi có status 4xx giữ nguyên thông điệp', () => {
    const handler = createErrorHandler({ service: 'test' });
    const err = Object.assign(new Error('Thiếu mã lớp'), { status: 400, code: 'MISSING_CLASS' });
    const res = makeRes();
    handler(err, { method: 'POST', originalUrl: '/x' }, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'Thiếu mã lớp');
    assert.equal(res.body.code, 'MISSING_CLASS');
});

test('errorHandler: headers đã gửi thì chuyển tiếp cho Express', () => {
    const handler = createErrorHandler({ service: 'test' });
    const res = makeRes();
    res.headersSent = true;
    let forwarded = null;
    handler(new Error('late'), { method: 'GET', originalUrl: '/x' }, res, err => { forwarded = err; });
    assert.ok(forwarded);
});

test('probeWithTimeout: ok / fail / timeout, không bao giờ reject', async () => {
    assert.equal(await probeWithTimeout(async () => 1, 200), 'ok');
    assert.equal(await probeWithTimeout(async () => { throw new Error('db down'); }, 200), 'fail: db down');
    const startedAt = Date.now();
    assert.equal(await probeWithTimeout(() => new Promise(() => {}), 100), 'timeout');
    assert.ok(Date.now() - startedAt < 800);
});

test('installHttpSafety: luôn đặt timeout socket', () => {
    const server = {};
    installHttpSafety(server, {
        requestTimeoutMs: 1234,
        headersTimeoutMs: 1234,
        keepAliveTimeoutMs: 1234,
    });
    assert.equal(server.requestTimeout, 1234);
    assert.equal(server.headersTimeout, 1234);
    assert.equal(server.keepAliveTimeout, 1234);
});

test('requestDeadline: quá hạn trả 504 REQUEST_TIMEOUT', async () => {
    const middleware = createRequestDeadline({ service: 'test', timeoutMs: 500 });
    let finish = null;
    const res = makeRes();
    res.once = (event, cb) => { if (event === 'finish') finish = cb; };
    res.on = () => {};
    middleware({ method: 'GET', originalUrl: '/slow' }, res, () => {});
    // Chờ timer bắn (middleware dùng unref nhưng vẫn chạy khi process sống).
    await new Promise(resolve => setTimeout(resolve, 650));
    assert.equal(res.statusCode, 504);
    assert.equal(res.body.code, 'REQUEST_TIMEOUT');
    if (finish) finish();
});

test('process guard: uncaughtException -> log + exit 1', async () => {
    const result = await runChild('uncaught');
    assert.equal(result.code, 1, `exit code phải là 1, nhận ${result.code} (signal ${result.signal})`);
    assert.match(result.stderr, /UNCAUGHT EXCEPTION/);
    assert.match(result.stderr, /boom-uncaught/);
});

test('process guard: unhandledRejection -> log + exit 1', async () => {
    const result = await runChild('rejection');
    assert.equal(result.code, 1, `exit code phải là 1, nhận ${result.code} (signal ${result.signal})`);
    assert.match(result.stderr, /UNHANDLED REJECTION/);
    assert.match(result.stderr, /boom-rejection/);
});

test('process guard: shutdown chủ động -> exit 0', async () => {
    const result = await runChild('graceful');
    assert.equal(result.code, 0);
    assert.match(result.stderr, /bắt đầu tắt an toàn/);
});
