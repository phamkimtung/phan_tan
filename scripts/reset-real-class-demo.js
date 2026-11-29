#!/usr/bin/env node
// scripts/reset-real-class-demo.js
// ------------------------------------------------------------------
// Reset lớp demo THẬT (mặc định TEST01_L01) bằng chính API nghiệp vụ:
//   - Đăng nhập từng tài khoản demo qua Gateway
//   - Gọi POST /api/registration/cancel cho đúng lớp demo
//   - Không xóa/sửa lớp, không đụng đăng ký của sinh viên khác
//   - Xóa cache + slot counter Redis của lớp để lần demo sau sạch
//
// Dùng cho lớp thật đã có sẵn (ví dụ TEST01_L01, sức chứa 1).
//
// Cách dùng:
//   npm run demo:reset
//   $env:DEMO_CLASS="TEST01_L01"; npm run demo:reset
// ------------------------------------------------------------------
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { Pool } = require('pg');
const { initRedis, closeRedis } = require('../shared/redis');

const GATEWAY = process.env.DEMO_GATEWAY_URL || 'http://localhost:3000';
const DEMO_CLASS = process.env.DEMO_CLASS || 'TEST01_L01';
const DEMO_NODE = (process.env.DEMO_NODE || 'CNTT').toUpperCase();
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || '123456';
const STUDENTS = (process.env.DEMO_STUDENTS || 'sv001,sv003')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

async function login(username) {
    const res = await fetch(`${GATEWAY}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: DEMO_PASSWORD }),
    });
    const body = await res.json().catch(() => ({}));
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
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
}

async function main() {
    if (!process.env.SHARED_DB_URL) {
        console.error('❌ Thiếu SHARED_DB_URL trong .env');
        process.exit(1);
    }

    console.log('');
    console.log('============================================================');
    console.log(' RESET LOP DEMO THAT');
    console.log('============================================================');
    console.log(` Gateway : ${GATEWAY}`);
    console.log(` Lop     : ${DEMO_CLASS} (node ${DEMO_NODE})`);
    console.log(` Tai khoan: ${STUDENTS.join(', ')}`);
    console.log('------------------------------------------------------------');

    for (const username of STUDENTS) {
        try {
            const auth = await login(username);
            if (!auth.token) {
                console.log(` ${username}: dang nhap that bai (${auth.status})`);
                continue;
            }
            const result = await cancel(auth.token, DEMO_CLASS);
            if (result.status === 200) {
                console.log(` ${username}: da huy dang ky (200)`);
            } else if (result.status === 404) {
                console.log(` ${username}: khong co dang ky hieu luc (404 - bo qua)`);
            } else {
                console.log(` ${username}: huy tra ${result.status} ${result.body?.error || ''}`);
            }
        } catch (err) {
            console.log(` ${username}: loi ${err.message}`);
        }
    }

    // Chờ Sync tiêu thụ event CANCELLED (nếu có) trước khi reset cache.
    await new Promise((resolve) => setTimeout(resolve, 3000));

    // Xóa cache + bộ đếm slot để lần demo sau đọc đúng DB.
    const redis = await initRedis({ label: 'reset-real-demo' });
    if (redis) {
        const keys = [
            `slot:avail:${DEMO_CLASS}`,
            `slot:holders:${DEMO_CLASS}`,
            `cache:classes:${DEMO_NODE}`,
            `cache:class:${DEMO_NODE}:${DEMO_CLASS}`,
            ...STUDENTS.map((u) => `cache:my:${DEMO_NODE}:${u.toUpperCase()}`),
        ];
        await redis.del(keys);
        console.log(` Redis   : da xoa ${keys.length} key cache/slot`);
    }

    // Xác nhận trạng thái slot thật trong node DB.
    const urlVar = `NODE_${DEMO_NODE}_URL`;
    if (process.env[urlVar]) {
        const db = new Pool({
            connectionString: process.env[urlVar],
            ssl: { rejectUnauthorized: false },
        });
        try {
            const cls = await db.query(`
                SELECT ma_lop, ma_mon, si_so_toi_da, si_so_da_dang_ky, si_so_con_lai, trang_thai
                FROM lop_hoc_phan WHERE ma_lop = $1
            `, [DEMO_CLASS]);
            const regs = await db.query(`
                SELECT ma_sv, trang_thai FROM dang_ky_hoc_phan
                WHERE ma_lop = $1 AND trang_thai IN ('PENDING','CONFIRMED')
            `, [DEMO_CLASS]);
            console.log('------------------------------------------------------------');
            if (cls.rowCount === 0) {
                console.log(` ❌ Khong tim thay lop ${DEMO_CLASS} tren ${DEMO_NODE}`);
            } else {
                const c = cls.rows[0];
                console.log(` Lop ${c.ma_lop} (${c.ma_mon}): ${c.si_so_da_dang_ky}/${c.si_so_toi_da}, con ${c.si_so_con_lai} slot, ${c.trang_thai}`);
            }
            if (regs.rowCount === 0) {
                console.log(' Khong con dang ky PENDING/CONFIRMED nao.');
            } else {
                console.log(' Dang ky con hieu luc:', regs.rows);
            }
        } finally {
            await db.end().catch(() => {});
        }
    }

    console.log('============================================================');
    console.log('');
    await closeRedis().catch(() => {});
}

main().catch((err) => {
    console.error('❌ reset-real-class-demo loi:', err.message);
    process.exit(1);
});
