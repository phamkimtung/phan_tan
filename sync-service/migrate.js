// sync-service/migrate.js
// Chạy migration Shared DB. Không tự động chạy khi start server để tránh thay đổi ngoài ý muốn.
const fs = require('fs');
const path = require('path');
const { sharedPool } = require('./config/db');

const MIGRATION_FILE = path.join(__dirname, 'migrations', '001_shared_sync.sql');

async function migrate() {
    if (!sharedPool) {
        throw new Error('Thiếu SHARED_DB_URL trong .env.');
    }

    const sql = fs.readFileSync(MIGRATION_FILE, 'utf8');
    console.log(`[Migrate] Đang chạy ${path.basename(MIGRATION_FILE)} trên Shared DB...`);
    await sharedPool.query(sql);
    console.log('[Migrate] Hoàn tất.');
}

migrate()
    .catch(err => {
        console.error('[Migrate] Thất bại:', err.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        if (sharedPool) await sharedPool.end().catch(() => {});
    });
