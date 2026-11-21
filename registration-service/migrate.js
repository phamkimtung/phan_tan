// registration-service/migrate.js
// Chạy migration an toàn cho Node DB hiện tại (NODE_NAME).
//   npm run migrate:reg
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { Pool } = require('pg');

const NODE_NAME = (process.env.NODE_NAME || 'CNTT').toUpperCase();
const connectionString = process.env[`NODE_${NODE_NAME}_URL`];

if (!connectionString) {
    console.error(`❌ Thiếu NODE_${NODE_NAME}_URL trong .env`);
    process.exit(1);
}

const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
    max: 1,
    application_name: `migrate-${NODE_NAME}`,
});

async function main() {
    console.log(`\n📌 Migration Node ${NODE_NAME}...`);

    // 1) Kiểm tra đăng ký trùng còn hiệu lực — unique index sẽ fail nếu có.
    const dup = await pool.query(`
        SELECT ma_sv, ma_lop, COUNT(*)::int AS so_luong
        FROM dang_ky_hoc_phan
        WHERE trang_thai IN ('PENDING','CONFIRMED')
        GROUP BY ma_sv, ma_lop
        HAVING COUNT(*) > 1
        ORDER BY so_luong DESC
        LIMIT 20
    `);

    if (dup.rowCount > 0) {
        console.error('❌ Phát hiện đăng ký trùng còn hiệu lực. Hãy xử lý trước khi migrate:');
        for (const row of dup.rows) {
            console.error(`   - SV ${row.ma_sv} | lớp ${row.ma_lop} | ${row.so_luong} bản ghi`);
        }
        console.error('\nGợi ý: giữ lại bản ghi CONFIRMED/PENDING mới nhất, chuyển các bản còn lại thành CANCELLED.');
        process.exitCode = 1;
        return;
    }

    // 2) Chạy migration theo thứ tự. Mỗi file đều idempotent.
    const migrationFiles = [
        '002_concurrency_safety.sql',
        '003_lost_update_deadlock.sql',
        '004_hold_expiry.sql',
        '005_idempotency.sql',
        '005_outbox_cleanup_index.sql',
    ];

    for (const file of migrationFiles) {
        const sqlPath = path.join(__dirname, 'migrations', file);
        const sql = fs.readFileSync(sqlPath, 'utf8');
        await pool.query(sql);
        console.log(`✅ Đã áp dụng ${file} cho Node ${NODE_NAME}`);
    }
}

main()
    .catch((err) => {
        console.error(`❌ Lỗi migration Node ${NODE_NAME}:`, err.message);
        process.exitCode = 1;
    })
    .finally(() => pool.end());
