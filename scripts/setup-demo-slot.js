#!/usr/bin/env node
// scripts/setup-demo-slot.js
// ------------------------------------------------------------------
// Tạo / reset lớp demo "còn đúng 1 slot" để trình diễn tranh chấp:
//   - Lớp: LHP_DEMO_01 (môn DEMO101, khoa KT)
//   - Sức chứa: 1, đã đăng ký: 0, còn lại: 1
//   - Không có lịch học để tránh trùng lịch với dữ liệu demo
//   - Xóa đăng ký cũ của lớp này trên Node KT + Shared DB
//   - Xóa cache/slot counter trên Redis
//
// Chỉ tác động đúng lớp DEMO, không sửa lớp thật.
//
// Cách dùng:
//   node scripts/setup-demo-slot.js
//   npm run demo:reset
// ------------------------------------------------------------------
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { Pool } = require('pg');
const { initRedis, getRedis, closeRedis } = require('../shared/redis');

const DEMO_CLASS = process.env.DEMO_CLASS || 'LHP_DEMO_01';
const DEMO_COURSE = process.env.DEMO_COURSE || 'DEMO101';
const DEMO_STUDENTS = (process.env.DEMO_STUDENTS || 'SV001,SV003')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

const ssl = { rejectUnauthorized: false };

function requireEnv(name) {
    if (!process.env[name]) {
        console.error(`❌ Thiếu ${name} trong .env`);
        process.exit(1);
    }
}

async function main() {
    requireEnv('NODE_KT_URL');
    requireEnv('SHARED_DB_URL');

    const kt = new Pool({ connectionString: process.env.NODE_KT_URL, ssl });
    const shared = new Pool({ connectionString: process.env.SHARED_DB_URL, ssl });

    try {
        // 1) Môn học demo (idempotent)
        await kt.query(`
            INSERT INTO mon_hoc (ma_mon, ten_mon, so_tin_chi, loai_mon, ma_khoa, mo_ta, trang_thai)
            VALUES ($1, 'Lop Demo 1 Slot', 3, 'TU_CHON', 'KT',
                    'Mon hoc tao rieng cho demo tranh chap slot', 'ACTIVE')
            ON CONFLICT (ma_mon) DO UPDATE
            SET ten_mon = EXCLUDED.ten_mon,
                ma_khoa = EXCLUDED.ma_khoa,
                trang_thai = 'ACTIVE'
        `, [DEMO_COURSE]);

        // 2) Xóa đăng ký + lịch cũ của lớp demo trên Node KT
        const delReg = await kt.query(
            'DELETE FROM dang_ky_hoc_phan WHERE ma_lop = $1',
            [DEMO_CLASS],
        );
        await kt.query('DELETE FROM lich_hoc WHERE ma_lop = $1', [DEMO_CLASS]);

        // 3) Upsert lớp demo: đúng 1 slot, đang mở
        await kt.query(`
            INSERT INTO lop_hoc_phan
                (ma_lop, ma_mon, ma_khoa, ma_gv, hoc_ky, nam_hoc,
                 si_so_toi_da, si_so_da_dang_ky, si_so_con_lai,
                 phong_hoc, trang_thai)
            VALUES ($1, $2, 'KT', 'GV_KT_001', 'HK1', '2026-2027',
                    1, 0, 1, 'DEMO', 'MO')
            ON CONFLICT (ma_lop) DO UPDATE
            SET ma_mon = EXCLUDED.ma_mon,
                ma_khoa = EXCLUDED.ma_khoa,
                ma_gv = EXCLUDED.ma_gv,
                hoc_ky = EXCLUDED.hoc_ky,
                nam_hoc = EXCLUDED.nam_hoc,
                si_so_toi_da = 1,
                si_so_da_dang_ky = 0,
                si_so_con_lai = 1,
                phong_hoc = 'DEMO',
                trang_thai = 'MO'
        `, [DEMO_CLASS, DEMO_COURSE]);

        // 4) Xóa projection cũ của lớp demo trong Shared DB
        const delShared = await shared.query(
            'DELETE FROM dang_ky_hoc_phan WHERE ma_lhp = $1',
            [DEMO_CLASS],
        );

        // 5) Xóa cache + bộ đếm slot trên Redis
        let redisCleared = [];
        const redis = await initRedis({ label: 'setup-demo' });
        if (redis) {
            const keys = [
                `slot:avail:${DEMO_CLASS}`,
                `slot:holders:${DEMO_CLASS}`,
                'cache:classes:KT',
                `cache:class:KT:${DEMO_CLASS}`,
                ...DEMO_STUDENTS.map((sv) => `cache:my:KT:${sv}`),
            ];
            await redis.del(keys);
            redisCleared = keys;
        }

        // 6) Kiểm tra lại
        const cls = await kt.query(`
            SELECT ma_lop, ma_mon, si_so_toi_da, si_so_da_dang_ky, si_so_con_lai, trang_thai
            FROM lop_hoc_phan WHERE ma_lop = $1
        `, [DEMO_CLASS]);
        const regs = await kt.query(
            'SELECT COUNT(*)::int AS n FROM dang_ky_hoc_phan WHERE ma_lop = $1',
            [DEMO_CLASS],
        );
        const sharedRegs = await shared.query(
            'SELECT COUNT(*)::int AS n FROM dang_ky_hoc_phan WHERE ma_lhp = $1',
            [DEMO_CLASS],
        );

        console.log('');
        console.log('============================================================');
        console.log(' LOP DEMO DA SAN SANG');
        console.log('============================================================');
        console.log(` Lop        : ${DEMO_CLASS}`);
        console.log(` Mon        : ${DEMO_COURSE} - Lop Demo 1 Slot`);
        console.log(` Suc chua   : ${cls.rows[0]?.si_so_toi_da}`);
        console.log(` Da dang ky : ${cls.rows[0]?.si_so_da_dang_ky}`);
        console.log(` Con lai    : ${cls.rows[0]?.si_so_con_lai}`);
        console.log(` Trang thai : ${cls.rows[0]?.trang_thai}`);
        console.log(` Node KT xoa: ${delReg.rowCount} dang ky cu`);
        console.log(` Shared xoa : ${delShared.rowCount} projection cu`);
        console.log(` Redis xoa  : ${redisCleared.length} key`);
        console.log(` Tai khoan  : ${DEMO_STUDENTS.join(', ')} (mat khau demo 123456)`);
        console.log('============================================================');
        console.log(' Mo 2 trinh duyet/an danh, dang nhap 2 tai khoan tren,');
        console.log(` cung bam dang ky ${DEMO_CLASS}. Chi 1 nguoi duoc slot.`);
        console.log('');
    } finally {
        await closeRedis().catch(() => {});
        await kt.end().catch(() => {});
        await shared.end().catch(() => {});
    }
}

main().catch((err) => {
    console.error('❌ setup-demo-slot loi:', err.message);
    process.exit(1);
});
