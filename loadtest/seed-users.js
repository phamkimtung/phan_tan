#!/usr/bin/env node
'use strict';

// loadtest/seed-users.js
// ------------------------------------------------------------------
// Sinh N tài khoản sinh viên dùng riêng cho load test:
//   username: lt0001..ltNNNN
//   ma_sv   : LT0001..LTNNNN
//   mật khẩu: loadtest123 (mặc định)
//
// Tài khoản được ghi vào Shared DB (Neon) và danh sách được lưu tại
// loadtest/accounts.json để Locust dùng. Script idempotent: chạy lại sẽ
// cập nhật mật khẩu/thông tin thay vì tạo trùng.
//
// Cách dùng:
//   npm run loadtest:seed
//   npm run loadtest:seed -- --count 100
//   $env:LOADTEST_USERS=100; npm run loadtest:seed
//
// Lưu ý: đây là tài khoản test, không dùng mật khẩu thật.
// ------------------------------------------------------------------

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const fs = require('fs');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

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

const positionalCount = process.argv.slice(2).find((a) => /^\d+$/.test(a));
const rawCount = argValue(
    'count',
    process.env.LOADTEST_USERS || positionalCount || '50',
);
const COUNT = Math.max(1, Math.min(10000, parseInt(rawCount, 10) || 50));

const PASSWORD = String(
    argValue('password', process.env.LOADTEST_PASSWORD || 'loadtest123'),
);
const USERNAME_PREFIX = String(
    argValue('prefix', process.env.LOADTEST_USER_PREFIX || 'lt'),
);
const MA_SV_PREFIX = String(
    argValue('ma-sv-prefix', process.env.LOADTEST_MA_SV_PREFIX || 'LT'),
);
const KHOA = String(argValue('khoa', process.env.LOADTEST_KHOA || 'CNTT')).toUpperCase();
const TARGET_CLASS = String(
    argValue('class', process.env.LOADTEST_CLASS || 'TEST01_L01'),
);
const TARGET_NODE = String(
    argValue('node', process.env.LOADTEST_NODE || 'CNTT'),
).toUpperCase();
const GATEWAY = String(
    argValue('gateway', process.env.LOADTEST_GATEWAY || 'http://localhost:3000'),
);

const WIDTH = Math.max(4, String(COUNT).length);

function pad(n) {
    return String(n).padStart(WIDTH, '0');
}

function sslOption() {
    return { rejectUnauthorized: false };
}

async function main() {
    if (!process.env.SHARED_DB_URL) {
        console.error('❌ Thiếu SHARED_DB_URL trong .env');
        process.exit(1);
    }

    if (!/^[a-zA-Z0-9_]+$/.test(USERNAME_PREFIX)) {
        console.error('❌ --prefix chỉ được chứa chữ, số, dấu gạch dưới.');
        process.exit(1);
    }
    if (!/^[A-Za-z0-9_]+$/.test(MA_SV_PREFIX)) {
        console.error('❌ --ma-sv-prefix chỉ được chứa chữ, số, dấu gạch dưới.');
        process.exit(1);
    }

    console.log('');
    console.log('============================================================');
    console.log(' SEED TÀI KHOẢN LOAD TEST');
    console.log('============================================================');
    console.log(` Số tài khoản : ${COUNT}`);
    console.log(` Username     : ${USERNAME_PREFIX}${pad(1)} .. ${USERNAME_PREFIX}${pad(COUNT)}`);
    console.log(` Mã SV        : ${MA_SV_PREFIX}${pad(1)} .. ${MA_SV_PREFIX}${pad(COUNT)}`);
    console.log(` Khoa         : ${KHOA}`);
    console.log(` Lớp race     : ${TARGET_CLASS} (node ${TARGET_NODE})`);
    console.log(` Gateway      : ${GATEWAY}`);
    console.log('------------------------------------------------------------');

    // Cùng một mật khẩu => chỉ cần hash một lần cho tất cả tài khoản.
    const passwordHash = bcrypt.hashSync(PASSWORD, 10);

    const pool = new Pool({
        connectionString: process.env.SHARED_DB_URL,
        ssl: sslOption(),
    });

    const accounts = [];
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        for (let i = 1; i <= COUNT; i += 1) {
            const suffix = pad(i);
            const username = `${USERNAME_PREFIX}${suffix}`;
            const maSv = `${MA_SV_PREFIX}${suffix}`;
            const email = `${username}@loadtest.local`;
            const hoTen = `Load Test ${suffix}`;

            await client.query(
                `INSERT INTO sinh_vien
                    (ma_sv, ho_ten, ngay_sinh, gioi_tinh, email, so_dien_thoai,
                     ma_khoa, chuyen_nganh, khoa_hoc, trang_thai)
                 VALUES ($1, $2, DATE '2005-01-01', 'M', $3, NULL, $4,
                         'Load Test', 'K2025', 'DANG_HOC')
                 ON CONFLICT (ma_sv) DO UPDATE
                 SET ho_ten = EXCLUDED.ho_ten,
                     email = EXCLUDED.email,
                     ma_khoa = EXCLUDED.ma_khoa,
                     chuyen_nganh = EXCLUDED.chuyen_nganh,
                     khoa_hoc = EXCLUDED.khoa_hoc,
                     trang_thai = 'DANG_HOC'`,
                [maSv, hoTen, email, KHOA],
            );

            await client.query(
                `INSERT INTO tai_khoan
                    (username, password_hash, ma_sv, vai_tro, trang_thai)
                 VALUES ($1, $2, $3, 'SINH_VIEN', 'ACTIVE')
                 ON CONFLICT (username) DO UPDATE
                 SET password_hash = EXCLUDED.password_hash,
                     ma_sv = EXCLUDED.ma_sv,
                     vai_tro = 'SINH_VIEN',
                     trang_thai = 'ACTIVE'`,
                [username, passwordHash, maSv],
            );

            accounts.push({ username, ma_sv: maSv, password: PASSWORD });
        }

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }

    const payload = {
        generated_at: new Date().toISOString(),
        gateway: GATEWAY,
        class: TARGET_CLASS,
        node: TARGET_NODE,
        password: PASSWORD,
        users: accounts,
    };
    fs.writeFileSync(ACCOUNTS_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

    console.log(` Đã ghi ${COUNT} tài khoản vào Shared DB.`);
    console.log(` Đã tạo ${ACCOUNTS_FILE}`);
    console.log('------------------------------------------------------------');

    // Kiểm tra nhanh lớp race trên node tương ứng (nếu có URL).
    const nodeUrl = process.env[`NODE_${TARGET_NODE}_URL`];
    if (nodeUrl) {
        const nodePool = new Pool({ connectionString: nodeUrl, ssl: sslOption() });
        try {
            const cls = await nodePool.query(
                `SELECT ma_lop, ma_mon, si_so_toi_da, si_so_da_dang_ky,
                        si_so_con_lai, trang_thai
                 FROM lop_hoc_phan WHERE ma_lop = $1`,
                [TARGET_CLASS],
            );
            if (cls.rowCount === 0) {
                console.log(
                    ` ⚠️  Không thấy lớp ${TARGET_CLASS} trên node ${TARGET_NODE}.`,
                );
            } else {
                const c = cls.rows[0];
                console.log(
                    ` Lớp ${c.ma_lop} (${c.ma_mon}): ` +
                    `${c.si_so_da_dang_ky}/${c.si_so_toi_da}, ` +
                    `còn ${c.si_so_con_lai} slot, ${c.trang_thai}`,
                );
            }

            const active = await nodePool.query(
                `SELECT ma_sv, trang_thai
                 FROM dang_ky_hoc_phan
                 WHERE ma_lop = $1
                   AND ma_sv = ANY($2::varchar[])
                   AND trang_thai IN ('PENDING', 'CONFIRMED')`,
                [TARGET_CLASS, accounts.map((a) => a.ma_sv)],
            );
            if (active.rowCount > 0) {
                console.log(
                    ` ⚠️  ${active.rowCount} tài khoản load-test đang có đăng ký hiệu lực. ` +
                    'Chạy `npm run loadtest:reset` trước khi race.',
                );
            }
        } catch (err) {
            console.log(` ⚠️  Không kiểm tra được lớp race: ${err.message}`);
        } finally {
            await nodePool.end().catch(() => {});
        }
    }

    console.log('');
    console.log(' Bước tiếp theo:');
    console.log('   npm run loadtest:reset        # trả lớp về 1 slot');
    console.log('   npm run loadtest:ui           # mở Locust UI (browse)');
    console.log('   npm run loadtest:race         # race headless 50 VU');
    console.log('============================================================');
    console.log('');

    await pool.end().catch(() => {});
}

main().catch((err) => {
    console.error('❌ seed-users lỗi:', err.message);
    process.exit(1);
});
