#!/usr/bin/env node
'use strict';

/**
 * scripts/test-ha-failover.js
 * Kịch bản kiểm chứng High Availability (Horizontal Scaling + Load Balancing + Failover)
 * cho stack `docker-compose.ha.yml`:
 *   Nginx LB (:3000) -> [auth-1, auth-2, auth-3]
 *
 * 4 giai đoạn kiểm chứng:
 *   1. Load Balancing (Round-Robin): 30 request chia đều qua auth-1, auth-2, auth-3.
 *   2. Stateless Session: đăng nhập ở 1 instance, gọi /api/me 18 lần -> cả 3 instance
 *      đều xác thực thành công 200 OK mà không cần sticky session.
 *   3. Zero-Downtime Failover: tắt nóng lw-ha-auth-1 rồi lw-ha-auth-2 giữa lúc đang
 *      bắn request liên tục -> không rớt request, không văng đăng nhập, tải dồn sang auth-3.
 *   4. Auto-Recovery: bật lại lw-ha-auth-1 & lw-ha-auth-2 -> cả 3 instance tự quay lại pool.
 *
 * Chạy:
 *   npm run ha:up
 *   npm run test:ha
 */

const { execFileSync } = require('child_process');

const BASE_URL = (process.env.HA_URL || 'http://localhost:3000').replace(/\/+$/, '');
const USERNAME = process.env.HA_TEST_USER || 'sv001';
const PASSWORD = process.env.HA_TEST_PASS || '123456';
const CONTAINERS = {
    'auth-1': 'lw-ha-auth-1',
    'auth-2': 'lw-ha-auth-2',
    'auth-3': 'lw-ha-auth-3',
};

let passed = 0;
let failed = 0;

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

function header(title) {
    console.log('\n' + '='.repeat(68));
    console.log(' ' + title);
    console.log('='.repeat(68));
}

function check(condition, name, detail = '') {
    if (condition) {
        passed++;
        console.log(`  [PASS] ${name}${detail ? ' — ' + detail : ''}`);
    } else {
        failed++;
        console.error(`  [FAIL] ${name}${detail ? ' — ' + detail : ''}`);
    }
}

function docker(args) {
    return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

async function req(path, options = {}) {
    const res = await fetch(`${BASE_URL}${path}`, {
        ...options,
        signal: AbortSignal.timeout(8000),
    });
    const instance = res.headers.get('x-instance-id') || 'unknown';
    const upstream = res.headers.get('x-lb-upstream') || '';
    let body = null;
    try {
        body = await res.json();
    } catch {
        body = null;
    }
    return { status: res.status, instance, upstream, body };
}

async function waitForLbReady(timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(`${BASE_URL}/lb-health`, { signal: AbortSignal.timeout(2000) });
            if (res.status === 200) {
                const live = await req('/api/health/live');
                if (live.status === 200) return true;
            }
        } catch {
            // chờ stack sẵn sàng
        }
        await sleep(1500);
    }
    return false;
}

function formatCounts(counts) {
    return Object.entries(counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
}

async function main() {
    header('HA & LOAD BALANCING TEST — LUCKY WIZARD');
    console.log(`  Target URL : ${BASE_URL}`);
    console.log(`  Account    : ${USERNAME}`);

    const ready = await waitForLbReady(30000);
    if (!ready) {
        console.error('\n[ERROR] Stack HA chưa sẵn sàng tại ' + BASE_URL);
        console.error('Hãy chạy trước: npm run ha:up');
        process.exit(1);
    }

    const stoppedContainers = new Set();

    try {
        // ====================================================================
        // PHASE 1: Load Balancing (Round-Robin)
        // ====================================================================
        header('PHASE 1: Load Balancing (30 requests -> 3 replicas)');
        const lbCounts = {};
        let lbOk = 0;
        for (let i = 0; i < 30; i++) {
            const r = await req('/api/health/live');
            if (r.status === 200) lbOk++;
            lbCounts[r.instance] = (lbCounts[r.instance] || 0) + 1;
        }
        console.log('  Phân phối request:', formatCounts(lbCounts));
        check(lbOk === 30, '30/30 request /api/health/live trả 200 OK', `ok=${lbOk}`);
        check(
            lbCounts['auth-1'] > 0 && lbCounts['auth-2'] > 0 && lbCounts['auth-3'] > 0,
            'Cả 3 replica đều nhận tải (Round-Robin)',
            formatCounts(lbCounts)
        );

        // ====================================================================
        // PHASE 2: Stateless Session across Replicas
        // ====================================================================
        header('PHASE 2: Stateless Session (đăng nhập 1 lần, gọi xuyên 3 replica)');
        const loginRes = await req('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
        });
        const token = loginRes.body && loginRes.body.token;
        check(
            loginRes.status === 200 && Boolean(token),
            `Đăng nhập thành công qua ${loginRes.instance}`,
            `status=${loginRes.status}`
        );
        if (!token) {
            throw new Error('Không lấy được token đăng nhập, dừng test.');
        }

        const authHeaders = { Authorization: `Bearer ${token}` };
        const meCounts = {};
        let meOk = 0;
        for (let i = 0; i < 18; i++) {
            const r = await req('/api/me', { headers: authHeaders });
            if (r.status === 200 && r.body && r.body.user) meOk++;
            meCounts[r.instance] = (meCounts[r.instance] || 0) + 1;
        }
        console.log('  Xác thực /api/me phân phối:', formatCounts(meCounts));
        check(meOk === 18, '18/18 request /api/me đều 200 OK (không mất phiên)', `ok=${meOk}`);
        check(
            Object.keys(meCounts).length >= 3,
            'Token được xác thực đồng nhất trên cả 3 replica (Stateless)',
            formatCounts(meCounts)
        );

        // ====================================================================
        // PHASE 3: Live Failover (Zero-Downtime khi tắt nóng auth-1 và auth-2)
        // ====================================================================
        header('PHASE 3: Live Failover (tắt nóng auth-1 rồi auth-2 giữa lúc đang chạy)');

        // Bắt đầu luồng request nền liên tục trong lúc tắt container
        let stopTraffic = false;
        let bgTotal = 0;
        let bgOk = 0;
        let bgFail = 0;
        const bgPromise = (async () => {
            while (!stopTraffic) {
                bgTotal++;
                try {
                    const r = await req('/api/me', { headers: authHeaders });
                    if (r.status === 200) bgOk++;
                    else bgFail++;
                } catch {
                    bgFail++;
                }
                await sleep(150);
            }
        })();

        await sleep(500);
        console.log(`  >> Tắt nóng ${CONTAINERS['auth-1']}...`);
        docker(['stop', CONTAINERS['auth-1']]);
        stoppedContainers.add(CONTAINERS['auth-1']);
        await sleep(1000);

        const after1Counts = {};
        let after1Ok = 0;
        for (let i = 0; i < 12; i++) {
            const r = await req('/api/me', { headers: authHeaders });
            if (r.status === 200) after1Ok++;
            after1Counts[r.instance] = (after1Counts[r.instance] || 0) + 1;
        }
        console.log('  Sau khi tắt auth-1:', formatCounts(after1Counts));
        check(after1Ok === 12, 'Sau khi tắt auth-1: 12/12 request vẫn 200 OK', formatCounts(after1Counts));
        check(!after1Counts['auth-1'], 'Traffic đã chuyển hoàn toàn sang auth-2 và auth-3', formatCounts(after1Counts));

        console.log(`  >> Tắt nóng thêm ${CONTAINERS['auth-2']} (chỉ còn 1 replica sống)...`);
        docker(['stop', CONTAINERS['auth-2']]);
        stoppedContainers.add(CONTAINERS['auth-2']);
        await sleep(1000);

        const after2Counts = {};
        let after2Ok = 0;
        for (let i = 0; i < 10; i++) {
            const r = await req('/api/me', { headers: authHeaders });
            if (r.status === 200) after2Ok++;
            after2Counts[r.instance] = (after2Counts[r.instance] || 0) + 1;
        }
        console.log('  Sau khi tắt auth-1 & auth-2:', formatCounts(after2Counts));
        check(
            after2Ok === 10 && after2Counts['auth-3'] === 10,
            'Chỉ còn auth-3 sống: 10/10 request 200 OK, user vẫn giữ nguyên phiên đăng nhập',
            formatCounts(after2Counts)
        );

        stopTraffic = true;
        await bgPromise;
        console.log(`  Luồng nền trong lúc tắt 2 replica: total=${bgTotal}, ok=${bgOk}, fail=${bgFail}`);
        check(
            bgFail === 0,
            'Zero-Downtime: luồng request nền không rớt request nào trong lúc failover',
            `${bgOk}/${bgTotal} OK`
        );

        // ====================================================================
        // PHASE 4: Auto-Recovery (bật lại auth-1 & auth-2, tự nhập lại pool)
        // ====================================================================
        header('PHASE 4: Auto-Recovery (bật lại auth-1 & auth-2)');
        console.log(`  >> Bật lại ${CONTAINERS['auth-1']} và ${CONTAINERS['auth-2']}...`);
        docker(['start', CONTAINERS['auth-1'], CONTAINERS['auth-2']]);
        stoppedContainers.clear();

        // Chờ 2 container khởi động xong + hết fail_timeout=5s của Nginx
        console.log('  >> Chờ replica khởi động và Nginx tự đưa lại vào pool...');
        let recovered = false;
        let recCounts = {};
        const recDeadline = Date.now() + 30000;
        while (Date.now() < recDeadline) {
            await sleep(2000);
            recCounts = {};
            for (let i = 0; i < 15; i++) {
                const r = await req('/api/health/live');
                recCounts[r.instance] = (recCounts[r.instance] || 0) + 1;
            }
            if (recCounts['auth-1'] > 0 && recCounts['auth-2'] > 0 && recCounts['auth-3'] > 0) {
                recovered = true;
                break;
            }
        }
        console.log('  Phân phối sau hồi phục:', formatCounts(recCounts));
        check(
            recovered,
            'Cả 3 replica tự động quay lại phục vụ sau khi bật lại',
            formatCounts(recCounts)
        );
    } finally {
        // Luôn bật lại container đã dừng nếu test lỗi giữa chừng
        if (stoppedContainers.size > 0) {
            console.log('\n  [Cleanup] Bật lại container đã dừng:', [...stoppedContainers].join(', '));
            try {
                docker(['start', ...stoppedContainers]);
            } catch {
                // ignore
            }
        }
    }

    header(`TỔNG KẾT: ${passed} PASS / ${failed} FAIL`);
    if (failed > 0) process.exit(1);
}

main().catch((err) => {
    console.error('\n[FATAL]', err.message || err);
    process.exit(1);
});
