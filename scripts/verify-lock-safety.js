// scripts/verify-lock-safety.js
// Kiểm chứng THẬT (có ghi, tự dọn dẹp) trên từng Node DB:
//   1) Hai transaction đồng thời cùng tăng sĩ số: không mất cập nhật.
//   2) Hai transaction cùng UPDATE theo version cũ: chỉ đúng một thắng
//      (optimistic lock / compare-and-set chống Lost Update).
//   3) Ghi đè giá trị si_so_con_lai cũ: trigger DB tự tính lại, không lệch.
//
// Chỉ tạo một lớp tạm rồi xóa ở cuối. Không đụng dữ liệu thật.
//   node scripts/verify-lock-safety.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');

const NODES = ['CNTT', 'KT', 'CK'];
const TEMP_PREFIX = '__VL_';

function makeTempCode(node) {
    return `${TEMP_PREFIX}${node}_${Date.now().toString(36)}`;
}

async function withClient(pool, fn) {
    const client = await pool.connect();
    try {
        return await fn(client);
    } finally {
        client.release();
    }
}

async function runConcurrent(pool, tasks) {
    return Promise.all(tasks.map(task => withClient(pool, task)));
}

async function verifyNode(node) {
    const connectionString = process.env[`NODE_${node}_URL`];
    if (!connectionString) {
        console.log(`\n=== ${node}: chưa cấu hình NODE_${node}_URL ===`);
        return true;
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 4,
        application_name: `verify-lock-${node}`,
    });
    const maLop = makeTempCode(node);
    let ok = true;

    try {
        console.log(`\n=== Node ${node} ===`);

        // Tạo lớp tạm dựa trên một lớp có thật để không vướng khóa ngoại.
        const base = await pool.query('SELECT ma_lop FROM lop_hoc_phan LIMIT 1');
        if (base.rowCount === 0) {
            console.log('   (bỏ qua: DB chưa có lớp nào để tạo bản sao tạm)');
            return true;
        }
        const baseLop = base.rows[0].ma_lop;

        await pool.query(`
            INSERT INTO lop_hoc_phan
                (ma_lop, ma_mon, ma_khoa, ma_gv, hoc_ky, nam_hoc,
                 si_so_toi_da, si_so_da_dang_ky, si_so_con_lai, phong_hoc, trang_thai)
            SELECT $1, ma_mon, ma_khoa, ma_gv, hoc_ky, nam_hoc,
                   1, 0, 1, phong_hoc, 'MO'
            FROM lop_hoc_phan
            WHERE ma_lop = $2
            `, [maLop, baseLop]);

        // ------------------------------------------------------------
        // 1) Hai transaction cùng tăng sĩ số (atomic, không lost update)
        // ------------------------------------------------------------
        const increment = async (client) => {
            try {
                await client.query('BEGIN');
                const result = await client.query(`
                    UPDATE lop_hoc_phan
                    SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
                        si_so_con_lai    = si_so_con_lai    - 1,
                        version          = version + 1,
                        updated_at       = CURRENT_TIMESTAMP
                    WHERE ma_lop = $1
                      AND si_so_con_lai > 0
                      AND si_so_da_dang_ky < si_so_toi_da
                `, [maLop]);
                await client.query('COMMIT');
                return result.rowCount;
            } catch (err) {
                await client.query('ROLLBACK').catch(() => {});
                throw err;
            }
        };

        const winners = await runConcurrent(pool, [increment, increment]);
        const totalWinners = winners.reduce((sum, n) => sum + n, 0);
        const afterIncrement = await pool.query(`
            SELECT si_so_toi_da, si_so_da_dang_ky, si_so_con_lai
            FROM lop_hoc_phan WHERE ma_lop = $1
        `, [maLop]);
        const row1 = afterIncrement.rows[0];
        const pass1 = totalWinners === 1
            && row1.si_so_da_dang_ky === 1
            && row1.si_so_con_lai === 0;
        console.log(`1) Hai transaction tăng sĩ số: ${totalWinners}/2 thắng, `
            + `da_dang_ky=${row1.si_so_da_dang_ky}, con_lai=${row1.si_so_con_lai}`
            + ` -> ${pass1 ? 'OK' : 'FAIL'}`);
        if (!pass1) ok = false;

        // ------------------------------------------------------------
        // 2) Compare-and-set theo version: chỉ một transaction thắng
        // ------------------------------------------------------------
        await pool.query(`
            UPDATE lop_hoc_phan
            SET si_so_da_dang_ky = 0, si_so_con_lai = si_so_toi_da,
                version = version + 1, updated_at = CURRENT_TIMESTAMP
            WHERE ma_lop = $1
        `, [maLop]);

        const versionRes = await pool.query(
            'SELECT version FROM lop_hoc_phan WHERE ma_lop = $1',
            [maLop],
        );
        const staleVersion = versionRes.rows[0].version;

        const casUpdate = async (client) => {
            try {
                await client.query('BEGIN');
                const result = await client.query(`
                    UPDATE lop_hoc_phan
                    SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
                        si_so_con_lai    = si_so_con_lai    - 1
                    WHERE ma_lop = $1 AND version = $2
                `, [maLop, staleVersion]);
                await client.query('COMMIT');
                return result.rowCount;
            } catch (err) {
                await client.query('ROLLBACK').catch(() => {});
                throw err;
            }
        };

        const casWinners = await runConcurrent(pool, [casUpdate, casUpdate]);
        const totalCas = casWinners.reduce((sum, n) => sum + n, 0);
        const pass2 = totalCas === 1;
        console.log(`2) Hai transaction dùng cùng version cũ: ${totalCas}/2 thắng `
            + `-> ${pass2 ? 'OK (không lost update)' : 'FAIL'}`);
        if (!pass2) ok = false;

        // ------------------------------------------------------------
        // 3) Ghi đè si_so_con_lai cũ: trigger DB tự suy ra lại
        // ------------------------------------------------------------
        await pool.query(`
            UPDATE lop_hoc_phan
            SET si_so_da_dang_ky = 0,
                si_so_con_lai    = 999
            WHERE ma_lop = $1
        `, [maLop]);
        const derived = await pool.query(`
            SELECT si_so_toi_da, si_so_da_dang_ky, si_so_con_lai
            FROM lop_hoc_phan WHERE ma_lop = $1
        `, [maLop]);
        const row3 = derived.rows[0];
        const pass3 = row3.si_so_con_lai === row3.si_so_toi_da - row3.si_so_da_dang_ky;
        console.log(`3) Ghi con_lai=999 (sai): DB tự sửa thành ${row3.si_so_con_lai} `
            + `-> ${pass3 ? 'OK' : 'FAIL'}`);
        if (!pass3) ok = false;

        console.log(ok
            ? '   ✅ Node này chống Lost Update đúng.'
            : '   ❌ Node này CHƯA đạt — kiểm tra migration 003.');
    } catch (err) {
        ok = false;
        console.error(`   ❌ Lỗi kiểm tra ${node}: ${err.message}`);
    } finally {
        await pool.query('DELETE FROM lop_hoc_phan WHERE ma_lop = $1', [maLop]).catch(() => {});
        await pool.end();
    }
    return ok;
}

(async () => {
    console.log('🔒 Kiểm chứng Lost Update / khoá lạc quan (tự tạo & xoá dữ liệu tạm)');
    const results = [];
    for (const node of NODES) {
        results.push(await verifyNode(node));
    }
    if (results.every(Boolean)) {
        console.log('\n✅ Tất cả Node ĐẠT.');
        process.exit(0);
    }
    console.error('\n❌ Có Node KHÔNG ĐẠT.');
    process.exit(1);
})();
