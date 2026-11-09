// scripts/audit-slots.js
// Kiểm tra (CHỈ ĐỌC) dữ liệu đăng ký bất thường trên cả 3 Node DB:
//   1) Một SV có nhiều đăng ký còn hiệu lực cho cùng một lớp.
//   2) Lớp có số đăng ký còn hiệu lực > sĩ số tối đa (oversell thật sự).
//   3) Cột sĩ số bị lệch so với số đăng ký thực tế.
//
//   node scripts/audit-slots.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');

const NODES = ['CNTT', 'KT', 'CK'];

async function auditNode(node) {
    const connectionString = process.env[`NODE_${node}_URL`];
    if (!connectionString) {
        console.log(`\n=== ${node}: chưa cấu hình NODE_${node}_URL ===`);
        return;
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        application_name: `audit-${node}`,
    });

    try {
        console.log(`\n=== Node ${node} ===`);

        const dup = await pool.query(`
            SELECT ma_sv, ma_lop, COUNT(*)::int AS so_luong
            FROM dang_ky_hoc_phan
            WHERE trang_thai IN ('PENDING','CONFIRMED')
            GROUP BY ma_sv, ma_lop
            HAVING COUNT(*) > 1
            ORDER BY so_luong DESC, ma_sv, ma_lop
        `);
        console.log(`1) Đăng ký trùng còn hiệu lực: ${dup.rowCount}`);
        for (const row of dup.rows) {
            console.log(`   - SV ${row.ma_sv} | lớp ${row.ma_lop} | ${row.so_luong} bản ghi`);
        }

        const oversold = await pool.query(`
            SELECT l.ma_lop, l.si_so_toi_da, COUNT(dk.id)::int AS dang_hoat_dong
            FROM lop_hoc_phan l
            JOIN dang_ky_hoc_phan dk
              ON dk.ma_lop = l.ma_lop
             AND dk.trang_thai IN ('PENDING','CONFIRMED')
            GROUP BY l.ma_lop, l.si_so_toi_da
            HAVING COUNT(dk.id) > l.si_so_toi_da
            ORDER BY (COUNT(dk.id) - l.si_so_toi_da) DESC
        `);
        console.log(`2) Lớp bị oversell thật sự: ${oversold.rowCount}`);
        for (const row of oversold.rows) {
            console.log(`   - ${row.ma_lop} | tối đa ${row.si_so_toi_da} | đang hoạt động ${row.dang_hoat_dong}`);
        }

        const drift = await pool.query(`
            SELECT l.ma_lop, l.si_so_toi_da, l.si_so_da_dang_ky, l.si_so_con_lai,
                   COUNT(dk.id)::int AS dang_hoat_dong
            FROM lop_hoc_phan l
            LEFT JOIN dang_ky_hoc_phan dk
              ON dk.ma_lop = l.ma_lop
             AND dk.trang_thai IN ('PENDING','CONFIRMED')
            GROUP BY l.ma_lop, l.si_so_toi_da, l.si_so_da_dang_ky, l.si_so_con_lai
            HAVING l.si_so_da_dang_ky <> COUNT(dk.id)
                OR l.si_so_con_lai <> l.si_so_toi_da - COUNT(dk.id)
            ORDER BY abs(l.si_so_da_dang_ky - COUNT(dk.id)) DESC
        `);
        console.log(`3) Lớp bị lệch cột sĩ số: ${drift.rowCount}`);
        for (const row of drift.rows) {
            console.log(
                `   - ${row.ma_lop} | tối đa ${row.si_so_toi_da}`
                + ` | cột ghi ${row.si_so_da_dang_ky}/${row.si_so_con_lai}`
                + ` | thực tế ${row.dang_hoat_dong}`
            );
        }

        if (dup.rowCount === 0 && oversold.rowCount === 0 && drift.rowCount === 0) {
            console.log('   ✅ Không phát hiện bất thường.');
        }
    } catch (err) {
        console.error(`   ❌ Lỗi kiểm tra ${node}: ${err.message}`);
    } finally {
        await pool.end();
    }
}

(async () => {
    console.log('🔎 Audit slot đăng ký (chỉ đọc)');
    for (const node of NODES) {
        await auditNode(node);
    }
})();
