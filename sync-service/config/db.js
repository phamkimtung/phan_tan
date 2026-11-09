// sync-service/config/db.js
require('./env');
const { Pool } = require('pg');

const pgOpts = {
    ssl: { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || 5),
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

module.exports = { sharedPool };
