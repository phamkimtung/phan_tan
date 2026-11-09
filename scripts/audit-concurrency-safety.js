// scripts/audit-concurrency-safety.js
// Kiểm tra (CHỈ ĐỌC) mức độ sẵn sàng chống Lost Update / Deadlock trên 3 Node DB:
//   1) Có cột version + updated_at trên lop_hoc_phan và dang_ky_hoc_phan.
//   2) Có trigger tăng version và trigger suy ra sĩ số.
//   3) Cặp cột sĩ số nhất quán: si_so_con_lai = si_so_toi_da - si_so_da_dang_ky.
//
//   node scripts/audit-concurrency-safety.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');

const NODES = ['CNTT', 'KT', 'CK'];

async function auditNode(node) {
    const connectionString = process.env[`NODE_${node}_URL`];
    if (!connectionString) {
        console.log(`\n=== ${node}: chưa cấu hình NODE_${node}_URL ===`);
        return true;
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        application_name: `audit-concurrency-${node}`,
    });

    let ok = true;
    try {
        console.log(`\n=== Node ${node} ===`);

        const columns = await pool.query(`
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name IN ('lop_hoc_phan', 'dang_ky_hoc_phan')
              AND column_name IN ('version', 'updated_at')
        `);
        const found = new Set(columns.rows.map(r => `${r.table_name}.${r.column_name}`));
        for (const required of [
            'lop_hoc_phan.version',
            'lop_hoc_phan.updated_at',
            'dang_ky_hoc_phan.version',
            'dang_ky_hoc_phan.updated_at',
        ]) {
            const present = found.has(required);
            console.log(`- Cột ${required}: ${present ? 'OK' : 'THIẾU'}`);
            if (!present) ok = false;
        }

        const triggers = await pool.query(`
            SELECT tgname
            FROM pg_trigger
            WHERE NOT tgisinternal
              AND tgrelid IN ('lop_hoc_phan'::regclass, 'dang_ky_hoc_phan'::regclass)
        `);
        const triggerNames = new Set(triggers.rows.map(r => r.tgname));
        for (const required of [
            'trg_lop_row_version',
            'trg_dk_row_version',
            'trg_lop_a_derive_slots',
            'trg_lop_slot_bounds',
        ]) {
            const present = triggerNames.has(required);
            console.log(`- Trigger ${required}: ${present ? 'OK' : 'THIẾU'}`);
            if (!present) ok = false;
        }

        const drift = await pool.query(`
            SELECT COUNT(*)::int AS so_lop
            FROM lop_hoc_phan
            WHERE si_so_con_lai <> si_so_toi_da - si_so_da_dang_ky
        `);
        const driftCount = drift.rows[0]?.so_lop || 0;
        console.log(`- Lớp lệch cặp cột sĩ số: ${driftCount}`);
        if (driftCount > 0) ok = false;

        if (ok) console.log('   ✅ Sẵn sàng chống Lost Update / Deadlock.');
        else console.log('   ❌ Chưa đạt — chạy `npm run migrate:reg` rồi kiểm tra lại.');
    } catch (err) {
        ok = false;
        console.error(`   ❌ Lỗi kiểm tra ${node}: ${err.message}`);
    } finally {
        await pool.end();
    }
    return ok;
}

(async () => {
    console.log('🔎 Audit Lost Update / Deadlock (chỉ đọc)');
    const results = [];
    for (const node of NODES) {
        results.push(await auditNode(node));
    }
    if (results.every(Boolean)) {
        console.log('\n✅ Tất cả Node đạt yêu cầu.');
        process.exit(0);
    }
    console.error('\n❌ Có Node chưa đạt yêu cầu.');
    process.exit(1);
})();
