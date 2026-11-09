// scripts/fix-slots.js
// Sửa dữ liệu slot bị lệch trên cả 3 Node DB.
//
// MẶC ĐỊNH CHỈ CHẠY THỬ (dry-run), không ghi gì:
//   node scripts/fix-slots.js
//
// Ghi thật:
//   node scripts/fix-slots.js --apply
//
// Việc script làm:
//   1) Trong mỗi nhóm (ma_sv, ma_lop) có nhiều đăng ký còn hiệu lực, giữ lại
//      1 bản ghi tốt nhất (ưu tiên CONFIRMED, mới nhất) và chuyển phần còn lại
//      thành CANCELLED.
//   2) Tính lại si_so_da_dang_ky / si_so_con_lai cho MỌI lớp từ số đăng ký
//      còn hiệu lực thực tế.
//   3) Cập nhật lại bộ đếm slot trên Redis (best-effort).
//
// An toàn:
//   - Nếu một lớp có số đăng ký thực tế > sĩ số tối đa (oversell thật sự),
//     script DỪNG và không ghi gì cho node đó, vì cần quyết định thủ công
//     giữ sinh viên nào.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');

const APPLY = process.argv.includes('--apply');
const NODES = ['CNTT', 'KT', 'CK'];

async function fixNode(node) {
    const connectionString = process.env[`NODE_${node}_URL`];
    if (!connectionString) {
        console.log(`\n=== ${node}: chưa cấu hình NODE_${node}_URL, bỏ qua ===`);
        return [];
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        application_name: `fix-slots-${node}`,
    });

    const availRows = [];
    const client = await pool.connect();

    try {
        console.log(`\n=== Node ${node} ===`);
        await client.query('BEGIN');

        // Khoá bảng để không có ghi đồng thời trong lúc sửa.
        await client.query('LOCK TABLE dang_ky_hoc_phan, lop_hoc_phan IN SHARE ROW EXCLUSIVE MODE');

        const rows = await client.query(`
            SELECT id, ma_sv, ma_lop, trang_thai, thoi_gian_dang_ky
            FROM dang_ky_hoc_phan
            WHERE trang_thai IN ('PENDING','CONFIRMED')
            ORDER BY ma_sv, ma_lop,
                     CASE trang_thai WHEN 'CONFIRMED' THEN 0 ELSE 1 END,
                     thoi_gian_dang_ky DESC NULLS LAST,
                     id DESC
        `);

        const keep = new Map();
        const cancelIds = [];
        for (const row of rows.rows) {
            const key = `${row.ma_sv}|${row.ma_lop}`;
            if (!keep.has(key)) {
                keep.set(key, row);
            } else {
                cancelIds.push(row.id);
            }
        }

        console.log(`- Tổng đăng ký còn hiệu lực: ${rows.rowCount}`);
        console.log(`- Bản ghi trùng sẽ hủy: ${cancelIds.length}`);

        // Kiểm tra oversell thật sự dựa trên số đăng ký còn hiệu lực.
        const counts = new Map();
        for (const row of rows.rows) {
            counts.set(row.ma_lop, (counts.get(row.ma_lop) || 0) + 1);
        }
        const classes = await client.query(`
            SELECT ma_lop, si_so_toi_da, si_so_da_dang_ky, si_so_con_lai
            FROM lop_hoc_phan
        `);
        const oversold = [];
        for (const cls of classes.rows) {
            const active = counts.get(cls.ma_lop) || 0;
            if (active > cls.si_so_toi_da) {
                oversold.push({ ...cls, active });
            }
        }
        if (oversold.length > 0) {
            console.error('❌ Phát hiện lớp oversell thật sự, DỪNG để xử lý thủ công:');
            for (const cls of oversold) {
                console.error(`   - ${cls.ma_lop}: tối đa ${cls.si_so_toi_da}, đang có ${cls.active}`);
            }
            await client.query('ROLLBACK');
            return [];
        }

        if (cancelIds.length > 0) {
            await client.query(`
                UPDATE dang_ky_hoc_phan
                SET trang_thai = 'CANCELLED',
                    thoi_gian_huy = CURRENT_TIMESTAMP
                WHERE id = ANY($1::bigint[])
            `, [cancelIds]);
        }

        // Tính lại sĩ số từ dữ liệu thực tế.
        await client.query(`
            UPDATE lop_hoc_phan l
            SET si_so_da_dang_ky = sub.so_dang_ky,
                si_so_con_lai    = l.si_so_toi_da - sub.so_dang_ky,
                version          = l.version + 1,
                updated_at       = CURRENT_TIMESTAMP
            FROM (
                SELECT l2.ma_lop, COUNT(dk.id)::int AS so_dang_ky
                FROM lop_hoc_phan l2
                LEFT JOIN dang_ky_hoc_phan dk
                  ON dk.ma_lop = l2.ma_lop
                 AND dk.trang_thai IN ('PENDING','CONFIRMED')
                GROUP BY l2.ma_lop
            ) sub
            WHERE l.ma_lop = sub.ma_lop
        `);

        const after = await client.query(`
            SELECT ma_lop, si_so_toi_da, si_so_da_dang_ky, si_so_con_lai
            FROM lop_hoc_phan
            ORDER BY ma_lop
        `);
        availRows.push(...after.rows);

        for (const cls of after.rows) {
            console.log(`   • ${cls.ma_lop}: ${cls.si_so_da_dang_ky}/${cls.si_so_toi_da} (còn ${cls.si_so_con_lai})`);
        }

        if (APPLY) {
            await client.query('COMMIT');
            console.log(`✅ Đã ghi thay đổi cho Node ${node}`);
        } else {
            await client.query('ROLLBACK');
            console.log('🟡 Dry-run: chưa ghi gì. Chạy lại với --apply để áp dụng.');
        }
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error(`❌ Lỗi Node ${node}: ${err.message}`);
    } finally {
        client.release();
        await pool.end();
    }

    return availRows;
}

(async () => {
    console.log(APPLY ? '🛠  CHẾ ĐỘ GHI THẬT (--apply)' : '🔎 CHẾ ĐỘ CHẠY THỬ (dry-run)');

    const allAvail = [];
    for (const node of NODES) {
        const rows = await fixNode(node);
        for (const row of rows) {
            allAvail.push({ ...row, node });
        }
    }

    // Đồng bộ bộ đếm Redis ngay, không chờ job đối soát.
    if (APPLY && allAvail.length > 0) {
        try {
            const { initRedis, getRedis, closeRedis } = require('../shared/redis');
            const slots = require('../registration-service/lib/slotCounter');
            await initRedis({ label: 'fix-slots' });
            if (getRedis()) {
                const behind = allAvail.filter(row => row.node === process.env.NODE_NAME);
                // Nếu chạy từ root (không có NODE_NAME), đẩy toàn bộ; key Redis
                // gắn theo ma_lop nên không xung đột giữa các node.
                const rows = behind.length > 0 ? behind : allAvail;
                await slots.setAvailBatch(rows);
                console.log(`\n✅ Đã cập nhật bộ đếm Redis cho ${rows.length} lớp.`);
            }
            await closeRedis();
        } catch (err) {
            console.warn(`\n⚠️  Không cập nhật được Redis (job đối soát sẽ tự sửa): ${err.message}`);
        }
    }
})();
