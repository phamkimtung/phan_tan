// sync-service/config/db.js
require('./env');
const { Pool } = require('pg');

// Sync Service chỉ cần 1 pool nhỏ (chỉ ghi projection), trong khi Gateway/Evaluate/
// mỗi Node có nhiều pool hơn. Vì vậy cho phép override riêng bằng PG_POOL_MAX_SYNC,
// nếu không có thì dùng PG_POOL_MAX chung, cuối cùng mới là 5.
function resolvePoolMax(env = process.env) {
    const raw = env.PG_POOL_MAX_SYNC || env.PG_POOL_MAX || 5;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : 5;
}

const sslEnabled = String(process.env.PG_SSL || 'true').toLowerCase() !== 'false';

const pgOpts = {
    ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
    max: resolvePoolMax(),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 5000),
    keepAlive: true,
    application_name: 'sync-service',
};

if (!process.env.SHARED_DB_URL) {
    console.error('❌ Thiếu SHARED_DB_URL trong .env — Sync Service cần Shared DB để ghi projection.');
}

const sharedPool = process.env.SHARED_DB_URL
    ? new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts })
    : null;

module.exports = { sharedPool, resolvePoolMax, pgOpts };
