// sync-service/config/db.js
require('./env');
const { Pool } = require('pg');

const pgOpts = { ssl: { rejectUnauthorized: false } };

if (!process.env.SHARED_DB_URL) {
    console.error('❌ Thiếu SHARED_DB_URL trong .env — Sync Service cần Shared DB để ghi projection.');
}

const sharedPool = process.env.SHARED_DB_URL
    ? new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts })
    : null;

module.exports = { sharedPool };
