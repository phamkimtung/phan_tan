#!/usr/bin/env node
'use strict';

// loadtest/reset-users.js
// ------------------------------------------------------------------
// Trả lớp race về đúng 1 slot và dọn dữ liệu load test.
//
// Mặc định:
//   - Đăng nhập từng tài khoản load-test qua Gateway thật
//   - Gọi POST /api/registration/cancel cho lớp LOADTEST_CLASS
//   - Xóa cache/slot counter + rate-limit key trong Redis
//   - Kiểm tra lại sĩ số lớp trên node
//
// --purge:
//   - Xóa luôn đăng ký, tài khoản và sinh viên load-test khỏi DB
//   - Xóa loadtest/accounts.json
//
// Cách dùng:
//   npm run loadtest:reset
//   npm run loadtest:cleanup          # reset + purge tài khoản
//   npm run loadtest:cleanup -- --purge --class TEST01_L01
// ------------------------------------------------------------------

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const fs = require('fs');
const { Pool } = require('pg');
const { initRedis, closeRedis } = require('../shared/redis');

const LOADTEST_DIR = __dirname;
const ACCOUNTS_FILE = path.join(LOADTEST_DIR, 'accounts.json');

function argValue(name, fallback) {
    const args = process.argv.slice(2);
    const prefix = `--${name}=`;
    const inline = args.find((a) => a.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);

    const idx = args.indexOf(`--${name}`);
    if (idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--')) {
        return args[idx + 1];
    }
    return fallback;
}

function hasFlag(name) {
    return process.argv.slice(2).includes(`--${name}`);
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const GATEWAY = String(
    argValue('gateway', process.env.LOADTEST_GATEWAY || 'http://localhost:3000'),
).replace(/\/+$/, '');
const TARGET_CLASS = String(
    argValue('class', process.env.LOADTEST_CLASS || 'TEST01_L01'),
);
const TARGET_NODE = String(
    argValue('node', process.env.LOADTEST_NODE || 'CNTT'),
).toUpperCase();
const USERNAME_PREFIX = String(
    argValue('prefix', process.env.LOADTEST_USER_PREFIX || 'lt'),
);
const MA_SV_PREFIX = String(
    argValue('ma-sv-prefix', process.env.LOADTEST_MA_SV_PREFIX || 'LT'),
);
const DEFAULT_PASSWORD = String(
    argValue('password', process.env.LOADTEST_PASSWORD || 'loadtest123'),
);
const CONCURRENCY = Math.max(
    1,
    parseInt(argValue('concurrency', process.env.LOADTEST_CONCURRENCY || '8'), 10) || 8,
);
const PURGE = hasFlag('purge');

const USERNAME_RE = `^${escapeRegex(USERNAME_PREFIX)}[0-9]+$`;
const MA_SV_RE = `^${escapeRegex(MA_SV_PREFIX)}[0-9]+$`;

function sslOption() {
    return { rejectUnauthorized: false };
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadAccountsFromFile() {
    if (!fs.existsSync(ACCOUNTS_FILE)) return null;
    try {
        const raw = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
        const users = Array.isArray(raw) ? raw : raw.users || [];
        const password = (Array.isArray(raw) ? DEFAULT_PASSWORD : raw.password) || DEFAULT_PASSWORD;
        const accounts = users
            .map((u) => ({
                username: String(u.username || '').trim(),
                ma_sv: String(u.ma_sv || u.username || '').trim(),
                password: String(u.password || password),
            }))
            .filter((u) => u.username && u.ma_sv);
        return accounts.length ? accounts : null;
    } catch (err) {
        console.warn(`⚠️  Không đọc được accounts.json: ${err.message}`);
        return null;
    }
}

async function loadAccountsFromDb() {
    const pool = new Pool({
        connectionString: process.env.SHARED_DB_URL,
        ssl: sslOption(),
    });
    try {
        const result = await pool.query(
            `SELECT tk.username, tk.ma_sv
             FROM tai_khoan tk
             WHERE tk.username ~ $1 AND tk.ma_sv ~ $2
             ORDER BY tk.username`,
            [USERNAME_RE, MA_SV_RE],
        );
        return result.rows.map((r) => ({
            username: r.username,
            ma_sv: r.ma_sv,
            password: DEFAULT_PASSWORD,
        }));
    } finally {
        await pool.end().catch(() => {});
    }
}

async function login(account) {
    const res = await fetch(`${GATEWAY}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            username: account.username,
            password: account.password,
        }),
        signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let body = {};
    try {
        body = JSON.parse(text);
    } catch {
        body = {};
    }
    return { status: res.status, token: body.token, body };
}

async function cancel(token, maLop) {
    const res = await fetch(`${GATEWAY}/api/registration/cancel`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ma_lop: maLop }),
        signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    let body = {};
    try {
        body = JSON.parse(text);
    } catch {
        body = {};
    }
    return { status: res.status, body };
}

async function runInBatches(items, size, fn) {
    const results = [];
    for (let i = 0; i < items.length; i += size) {
        const batch = items.slice(i, i + size);
        const settled = await Promise.allSettled(batch.map(fn));
        results.push(...settled);
    }
    return results;
}

async function clearRedis(accounts) {
    const redis = await initRedis({ label: 'loadtest-reset' });
    if (!redis) {
        console.log(' Redis   : disabled/bỏ qua');
        return;
    }

    const keys = new Set([
        `slot:avail:${TARGET_CLASS}`,
        `slot:holders:${TARGET_CLASS}`,
        `cache:classes:${TARGET_NODE}`,
        `cache:class:${TARGET_NODE}:${TARGET_CLASS}`,
    ]);

    for (const account of accounts) {
        keys.add(`ratelimit:register:${account.ma_sv}`);
        keys.add(`ratelimit:write:${account.ma_sv}`);
        for (const node of ['CNTT', 'KT', 'CK']) {
            keys.add(`cache:my:${node}:${account.ma_sv}`);
        }
    }

    const list = [...keys];
    for (let i = 0; i < list.length; i += 200) {
        await redis.del(list.slice(i, i + 200));
    }
    console.log(` Redis   : đã xóa ${list.length} key cache/slot/rate-limit`);
}

async function purgeDatabase(accounts) {
    const shared = new Pool({
        connectionString: process.env.SHARED_DB_URL,
        ssl: sslOption(),
    });
    try {
        const regs = await shared.query(
            `DELETE FROM dang_ky_hoc_phan WHERE ma_sv ~ $1`,
            [MA_SV_RE],
        );
        const tk = await shared.query(
            `DELETE FROM tai_khoan WHERE username ~ $1 AND ma_sv ~ $2`,
            [USERNAME_RE, MA_SV_RE],
        );
        const sv = await shared.query(
            `DELETE FROM sinh_vien WHERE ma_sv ~ $1`,
            [MA_SV_RE],
        );
        console.log(
            ` Shared  : xóa ${regs.rowCount} đăng ký, ${tk.rowCount} tài khoản, ` +
            `${sv.rowCount} sinh viên load-test`,
        );
    } finally {
        await shared.end().catch(() => {});
    }

    for (const node of ['CNTT', 'KT', 'CK']) {
        const url = process.env[`NODE_${node}_URL`];
        if (!url) continue;
        const pool = new Pool({ connectionString: url, ssl: sslOption() });
        try {
            const regs = await pool.query(
                `DELETE FROM dang_ky_hoc_phan WHERE ma_sv ~ $1`,
                [MA_SV_RE],
            );
            if (regs.rowCount > 0) {
                console.log(` Node ${node}: xóa ${regs.rowCount} đăng ký load-test`);
            }
        } catch (err) {
            console.log(` Node ${node}: lỗi khi xóa đăng ký - ${err.message}`);
        } finally {
            await pool.end().catch(() => {});
        }
    }

    if (fs.existsSync(ACCOUNTS_FILE)) {
        fs.unlinkSync(ACCOUNTS_FILE);
        console.log(` Đã xóa ${ACCOUNTS_FILE}`);
    }
}

async function main() {
    if (!process.env.SHARED_DB_URL) {
        console.error('❌ Thiếu SHARED_DB_URL trong .env');
        process.exit(1);
    }

    console.log('');
    console.log('============================================================');
    console.log(' RESET / DỌN DỮ LIỆU LOAD TEST');
    console.log('============================================================');
    console.log(` Gateway : ${GATEWAY}`);
    console.log(` Lớp     : ${TARGET_CLASS} (node ${TARGET_NODE})`);
    console.log(` Chế độ  : ${PURGE ? 'reset + purge tài khoản' : 'reset lớp'}`);
    console.log('------------------------------------------------------------');

    let accounts = loadAccountsFromFile();
    if (!accounts) {
        console.log(' Không thấy accounts.json, đọc tài khoản load-test từ Shared DB...');
        accounts = await loadAccountsFromDb();
    }
    console.log(` Tài khoản: ${accounts.length}`);

    const results = await runInBatches(accounts, CONCURRENCY, async (account) => {
        const auth = await login(account);
        if (!auth.token) {
            return {
                account,
                loginStatus: auth.status,
                cancelStatus: null,
                error: auth.body?.error || 'không có token',
            };
        }
        const result = await cancel(auth.token, TARGET_CLASS);
        return {
            account,
            loginStatus: auth.status,
            cancelStatus: result.status,
            error: result.body?.error || '',
        };
    });

    let cancelled = 0;
    let noRegistration = 0;
    let failed = 0;

    for (const item of results) {
        if (item.status === 'rejected') {
            failed += 1;
            console.log(` LỖI     : ${item.reason?.message || item.reason}`);
            continue;
        }
        const r = item.value;
        if (r.cancelStatus === 200) {
            cancelled += 1;
        } else if (r.cancelStatus === 404) {
            noRegistration += 1;
        } else {
            failed += 1;
            console.log(
                ` ${r.account.username}: login=${r.loginStatus} ` +
                `cancel=${r.cancelStatus ?? '-'} ${r.error}`,
            );
        }
    }

    console.log('------------------------------------------------------------');
    console.log(` Đã hủy          : ${cancelled}`);
    console.log(` Không có đăng ký: ${noRegistration}`);
    console.log(` Lỗi             : ${failed}`);

    // Chờ Outbox Publisher + Sync Service tiêu thụ event CANCELLED.
    console.log(' Chờ Sync Service xử lý event (5s)...');
    await sleep(5000);

    await clearRedis(accounts);

    // Kiểm tra còn đăng ký hiệu lực nào của tài khoản load-test không.
    let activeCount = 0;
    const nodeUrl = process.env[`NODE_${TARGET_NODE}_URL`];
    if (nodeUrl) {
        const pool = new Pool({ connectionString: nodeUrl, ssl: sslOption() });
        try {
            const active = await pool.query(
                `SELECT ma_sv, trang_thai
                 FROM dang_ky_hoc_phan
                 WHERE ma_lop = $1
                   AND ma_sv ~ $2
                   AND trang_thai IN ('PENDING', 'CONFIRMED')`,
                [TARGET_CLASS, MA_SV_RE],
            );
            activeCount = active.rowCount;
            if (activeCount > 0) {
                console.log(' ⚠️  Còn đăng ký hiệu lực:', active.rows);
            }
        } finally {
            await pool.end().catch(() => {});
        }
    }

    if (PURGE) {
        if (activeCount > 0) {
            console.log(
                ' ❌ Không purge vì vẫn còn đăng ký hiệu lực. ' +
                'Hãy xử lý các đăng ký trên rồi chạy lại.',
            );
        } else {
            await purgeDatabase(accounts);
        }
    }

    // Xác nhận trạng thái slot thật trên node.
    if (nodeUrl) {
        const pool = new Pool({ connectionString: nodeUrl, ssl: sslOption() });
        try {
            const cls = await pool.query(
                `SELECT ma_lop, ma_mon, si_so_toi_da, si_so_da_dang_ky,
                        si_so_con_lai, trang_thai
                 FROM lop_hoc_phan WHERE ma_lop = $1`,
                [TARGET_CLASS],
            );
            console.log('------------------------------------------------------------');
            if (cls.rowCount === 0) {
                console.log(` ❌ Không tìm thấy lớp ${TARGET_CLASS} trên ${TARGET_NODE}`);
            } else {
                const c = cls.rows[0];
                console.log(
                    ` Lớp ${c.ma_lop} (${c.ma_mon}): ` +
                    `${c.si_so_da_dang_ky}/${c.si_so_toi_da}, ` +
                    `còn ${c.si_so_con_lai} slot, ${c.trang_thai}`,
                );
            }

            const allActive = await pool.query(
                `SELECT ma_sv, trang_thai
                 FROM dang_ky_hoc_phan
                 WHERE ma_lop = $1 AND trang_thai IN ('PENDING', 'CONFIRMED')`,
                [TARGET_CLASS],
            );
            if (allActive.rowCount === 0) {
                console.log(' Không còn đăng ký PENDING/CONFIRMED nào.');
            } else {
                console.log(' Đăng ký còn hiệu lực:', allActive.rows);
            }
        } finally {
            await pool.end().catch(() => {});
        }
    }

    console.log('============================================================');
    console.log('');

    await closeRedis().catch(() => {});

    if (failed > 0 || (PURGE && activeCount > 0)) {
        process.exitCode = 1;
    }
}

main().catch(async (err) => {
    console.error('❌ reset-users lỗi:', err.message);
    await closeRedis().catch(() => {});
    process.exit(1);
});
