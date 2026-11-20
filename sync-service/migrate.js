// sync-service/migrate.js
// Chạy toàn bộ migration Shared DB theo thứ tự tên file.
// Không tự động chạy khi start server để tránh thay đổi ngoài ý muốn.
const fs = require('fs');
const path = require('path');
const { sharedPool } = require('./config/db');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function listMigrations() {
    return fs.readdirSync(MIGRATIONS_DIR)
        .filter(file => file.toLowerCase().endsWith('.sql'))
        .sort();
}

async function migrate() {
    if (!sharedPool) {
        throw new Error('Thiếu SHARED_DB_URL trong .env.');
    }

    const files = listMigrations();
    console.log(`[Migrate] Áp dụng ${files.length} migration trên Shared DB...`);

    for (const file of files) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
        console.log(`[Migrate] -> ${file}`);
        await sharedPool.query(sql);
    }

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
