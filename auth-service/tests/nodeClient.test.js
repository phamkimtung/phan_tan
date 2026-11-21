// auth-service/tests/nodeClient.test.js
// Kiểm thử offline cho timeout + circuit breaker của Gateway.
//   node --test auth-service/tests
//
// Các tình huống mô phỏng đúng sự cố "một node sập/treo":
//   - Node không bao giờ trả lời  -> phải timeout & trả 504, không treo.
//   - Node chết hẳn (từ chối kết nối) -> 503 ngay.
//   - Node lỗi liên tiếp -> mạch mở, request sau fail-fast (không gọi mạng).
//   - Node hồi phục -> half-open thử lại 1 lần rồi đóng mạch.
//   - Lỗi nghiệp vụ 4xx KHÔNG bị coi là node chết.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createNodeClient } = require('../lib/nodeClient');

function listen(handler) {
    return new Promise(resolve => {
        const server = http.createServer(handler);
        server.listen(0, '127.0.0.1', () => {
            resolve({
                server,
                url: `http://127.0.0.1:${server.address().port}`,
                close: () => new Promise(done => {
                    server.closeAllConnections?.();
                    server.close(done);
                }),
            });
        });
    });
}

function makeClient(url, overrides = {}) {
    return createNodeClient({
        nodes: { CNTT: url },
        evaluateUrl: url,
        readTimeoutMs: 200,
        writeTimeoutMs: 200,
        evaluateTimeoutMs: 200,
        breaker: { failureThreshold: 3, openMs: 120, halfOpenMax: 1 },
        ...overrides,
    });
}

test('node khỏe: trả JSON bình thường, không mở mạch', async () => {
    const upstream = await listen((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data: [1, 2, 3] }));
    });

    try {
        const client = makeClient(upstream.url);
        const payload = await client.callNode('CNTT', '/api/registration/classes');
        assert.deepEqual(payload, { ok: true, data: [1, 2, 3] });
        assert.equal(client.snapshot()['node:CNTT'].state, 'CLOSED');
    } finally {
        await upstream.close();
    }
});

test('node treo: timeout nhanh, trả 504 thay vì giữ request vô hạn', async () => {
    const upstream = await listen(() => {
        // Cố tình không trả lời (mô phỏng process treo / mạng blackhole).
    });

    try {
        const client = makeClient(upstream.url);
        const startedAt = Date.now();
        await assert.rejects(
            () => client.callNode('CNTT', '/api/registration/classes'),
            (err) => {
                assert.equal(err.status, 504);
                assert.equal(err.code, 'UPSTREAM_TIMEOUT');
                return true;
            },
        );
        const elapsed = Date.now() - startedAt;
        assert.ok(elapsed < 1000, `phải timeout trong ~200ms, thực tế ${elapsed}ms`);
    } finally {
        await upstream.close();
    }
});

test('node chết hẳn: trả 503 và mở mạch sau N lỗi', async () => {
    // Lấy một port không có ai nghe.
    const tmp = await listen(() => {});
    await tmp.close();

    const client = makeClient(tmp.url);
    for (let i = 0; i < 3; i += 1) {
        await assert.rejects(
            () => client.callNode('CNTT', '/api/registration/classes'),
            err => err.status === 503,
        );
    }

    const snapshot = client.snapshot()['node:CNTT'];
    assert.equal(snapshot.state, 'OPEN');

    // Request tiếp theo phải fail-fast, không chờ timeout.
    const startedAt = Date.now();
    await assert.rejects(
        () => client.callNode('CNTT', '/api/registration/classes'),
        (err) => {
            assert.equal(err.status, 503);
            assert.equal(err.code, 'SERVICE_UNAVAILABLE');
            return true;
        },
    );
    assert.ok(Date.now() - startedAt < 80, 'mạch mở phải trả lỗi gần như tức thì');
});

test('node hồi phục: half-open thử lại rồi đóng mạch', async () => {
    let down = true;
    let calls = 0;
    const upstream = await listen((req, res) => {
        calls += 1;
        if (down) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'boom' }));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true }));
    });

    try {
        const client = makeClient(upstream.url, {
            breaker: { failureThreshold: 2, openMs: 150, halfOpenMax: 1 },
        });

        for (let i = 0; i < 2; i += 1) {
            await assert.rejects(() => client.callNode('CNTT', '/x'), err => err.status === 500);
        }
        assert.equal(client.snapshot()['node:CNTT'].state, 'OPEN');

        down = false;
        await new Promise(resolve => setTimeout(resolve, 180));

        const payload = await client.callNode('CNTT', '/x');
        assert.deepEqual(payload, { ok: true });
        assert.equal(client.snapshot()['node:CNTT'].state, 'CLOSED');
        assert.ok(calls >= 3);
    } finally {
        await upstream.close();
    }
});

test('lỗi nghiệp vụ 4xx không mở mạch', async () => {
    let calls = 0;
    const upstream = await listen((req, res) => {
        calls += 1;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Trùng lịch', code: 'SCHEDULE_CONFLICT' }));
    });

    try {
        const client = makeClient(upstream.url);
        for (let i = 0; i < 5; i += 1) {
            await assert.rejects(
                () => client.callNode('CNTT', '/x'),
                err => err.status === 400 && err.code === 'SCHEDULE_CONFLICT',
            );
        }
        assert.equal(calls, 5);
        assert.equal(client.snapshot()['node:CNTT'].state, 'CLOSED');
    } finally {
        await upstream.close();
    }
});

test('client ngắt kết nối: hủy lời gọi, không tính là node lỗi', async () => {
    const upstream = await listen(() => {});
    try {
        const client = makeClient(upstream.url, {
            breaker: { failureThreshold: 2, openMs: 1000, halfOpenMax: 1 },
        });
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 30);

        await assert.rejects(
            () => client.callNode('CNTT', '/x', { signal: controller.signal }),
            (err) => {
                assert.equal(err.status, 499);
                assert.equal(err.code, 'REQUEST_ABORTED');
                return true;
            },
        );
        assert.equal(client.snapshot()['node:CNTT'].state, 'CLOSED');
    } finally {
        await upstream.close();
    }
});

test('evaluate service dùng timeout riêng ngắn hơn write', async () => {
    const upstream = await listen(() => {});
    try {
        const client = makeClient(upstream.url, {
            evaluateTimeoutMs: 120,
            writeTimeoutMs: 5000,
        });
        const startedAt = Date.now();
        await assert.rejects(
            () => client.callEvaluate('/api/evaluate/prerequisites/check', {
                method: 'POST',
                body: '{}',
            }),
            err => err.status === 504,
        );
        assert.ok(Date.now() - startedAt < 800);
    } finally {
        await upstream.close();
    }
});

test('bulkhead: quá số lời gọi đồng thời thì trả SERVICE_BUSY ngay', async () => {
    const upstream = await listen(() => {
        // Treo để giữ slot in-flight.
    });
    try {
        const client = makeClient(upstream.url, { maxInflight: 1 });

        const first = client.callNode('CNTT', '/slow');
        await new Promise(resolve => setTimeout(resolve, 20));

        const startedAt = Date.now();
        await assert.rejects(
            () => client.callNode('CNTT', '/slow'),
            (err) => {
                assert.equal(err.status, 503);
                assert.equal(err.code, 'SERVICE_BUSY');
                return true;
            },
        );
        assert.ok(Date.now() - startedAt < 100, 'phải từ chối tức thì, không xếp hàng');

        // Lời gọi đầu timeout và trả slot; lần sau vẫn đi được (không mở mạch
        // vì SERVICE_BUSY không phải lỗi service).
        await assert.rejects(first, err => err.code === 'UPSTREAM_TIMEOUT');
        await assert.rejects(
            () => client.callNode('CNTT', '/slow'),
            err => err.code === 'UPSTREAM_TIMEOUT',
        );
        assert.equal(client.snapshot()['node:CNTT'].state, 'CLOSED');
        assert.equal(client.snapshot()['node:CNTT'].inflight, 0);
    } finally {
        await upstream.close();
    }
});

test('failover: primary thành công thì KHÔNG gọi secondary', async () => {
    let primaryCalls = 0;
    let secondaryCalls = 0;
    const reply = (name) => (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: name }));
    };
    const primary = await listen((req, res) => { primaryCalls += 1; reply('primary')(req, res); });
    const secondary = await listen((req, res) => { secondaryCalls += 1; reply('secondary')(req, res); });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [primary.url, secondary.url] },
            readTimeoutMs: 200,
            writeTimeoutMs: 200,
        });
        assert.deepEqual(await client.callNode('CNTT', '/x'), { from: 'primary' });
        assert.equal(primaryCalls, 1);
        assert.equal(secondaryCalls, 0);
        assert.ok(client.snapshot()['node:CNTT:0']);
        assert.ok(client.snapshot()['node:CNTT:1']);
    } finally {
        await primary.close();
        await secondary.close();
    }
});

test('failover: primary lỗi 5xx thì chuyển sang secondary cho GET', async () => {
    let primaryCalls = 0;
    let secondaryCalls = 0;
    const primary = await listen((req, res) => {
        primaryCalls += 1;
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'boom' }));
    });
    const secondary = await listen((req, res) => {
        secondaryCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'secondary' }));
    });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [primary.url, secondary.url] },
            readTimeoutMs: 200,
            writeTimeoutMs: 200,
            breaker: { failureThreshold: 5, openMs: 1000, halfOpenMax: 1 },
        });
        assert.deepEqual(await client.callNode('CNTT', '/x'), { from: 'secondary' });
        assert.equal(primaryCalls, 1);
        assert.equal(secondaryCalls, 1);
    } finally {
        await primary.close();
        await secondary.close();
    }
});

test('failover: POST với lỗi mơ hồ (5xx) KHÔNG thử endpoint khác', async () => {
    let primaryCalls = 0;
    let secondaryCalls = 0;
    const primary = await listen((req, res) => {
        primaryCalls += 1;
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'boom' }));
    });
    const secondary = await listen((req, res) => {
        secondaryCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'secondary' }));
    });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [primary.url, secondary.url] },
            readTimeoutMs: 200,
            writeTimeoutMs: 200,
        });
        await assert.rejects(
            () => client.callNode('CNTT', '/x', { method: 'POST', body: '{}' }),
            err => err.status === 500,
        );
        assert.equal(primaryCalls, 1);
        assert.equal(secondaryCalls, 0);
    } finally {
        await primary.close();
        await secondary.close();
    }
});

test('failover: POST có idempotency key thì retry cả khi primary trả 5xx', async () => {
    let primaryCalls = 0;
    let secondaryCalls = 0;
    const primary = await listen((req, res) => {
        primaryCalls += 1;
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'boom' }));
    });
    const secondary = await listen((req, res) => {
        secondaryCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'secondary' }));
    });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [primary.url, secondary.url] },
            readTimeoutMs: 200,
            writeTimeoutMs: 200,
        });
        const result = await client.callNode('CNTT', '/api/registration/register', {
            method: 'POST',
            body: '{}',
            headers: { 'x-idempotency-key': 'idem-123' },
        });
        assert.deepEqual(result, { from: 'secondary' });
        assert.equal(primaryCalls, 1);
        assert.equal(secondaryCalls, 1);
    } finally {
        await primary.close();
        await secondary.close();
    }
});

test('failover: POST có idempotency key thì retry cả khi primary timeout', async () => {
    let primaryCalls = 0;
    let secondaryCalls = 0;
    const primary = await listen(() => { primaryCalls += 1; /* treo */ });
    const secondary = await listen((req, res) => {
        secondaryCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'secondary' }));
    });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [primary.url, secondary.url] },
            readTimeoutMs: 200,
            writeTimeoutMs: 120,
        });
        const result = await client.callNode('CNTT', '/api/registration/register', {
            method: 'POST',
            body: '{}',
            headers: { 'x-idempotency-key': 'idem-456' },
        });
        assert.deepEqual(result, { from: 'secondary' });
        assert.equal(primaryCalls, 1);
        assert.equal(secondaryCalls, 1);
    } finally {
        await primary.close();
        await secondary.close();
    }
});

test('failover: POST khi primary chết hẳn vẫn chuyển sang secondary', async () => {
    const dead = await listen(() => {});
    const deadUrl = dead.url;
    await dead.close();

    let secondaryCalls = 0;
    const secondary = await listen((req, res) => {
        secondaryCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'secondary' }));
    });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [deadUrl, secondary.url] },
            readTimeoutMs: 200,
            writeTimeoutMs: 200,
        });
        assert.deepEqual(
            await client.callNode('CNTT', '/api/registration/register', { method: 'POST', body: '{}' }),
            { from: 'secondary' },
        );
        assert.equal(secondaryCalls, 1);
    } finally {
        await secondary.close();
    }
});

test('load balancing: chọn endpoint đang có ít request đang bay nhất', async () => {
    let primaryCalls = 0;
    let secondaryCalls = 0;
    const primary = await listen(async (req, res) => {
        primaryCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 250));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'primary' }));
    });
    const secondary = await listen((req, res) => {
        secondaryCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'secondary' }));
    });

    try {
        const client = createNodeClient({
            nodes: { CNTT: [primary.url, secondary.url] },
            readTimeoutMs: 1000,
            writeTimeoutMs: 1000,
        });
        await Promise.all([
            client.callNode('CNTT', '/x'),
            (async () => {
                await new Promise(resolve => setTimeout(resolve, 40));
                return client.callNode('CNTT', '/x');
            })(),
        ]);
        assert.equal(primaryCalls, 1);
        assert.equal(secondaryCalls, 1);
    } finally {
        await primary.close();
        await secondary.close();
    }
});
