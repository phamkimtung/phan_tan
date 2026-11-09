// registration-service/config/db.js
const fs = require('fs');
const path = require('path');
const candidateModules = [
    path.join(__dirname, '../node_modules'),
    path.join(__dirname, '../../auth-service/node_modules'),
    path.join(__dirname, '../../node_modules'),
];
for (const p of candidateModules) {
    if (fs.existsSync(p)) module.paths.push(p);
}

const { Pool } = require('pg');

// Giới hạn pool để tránh "connection storm" lên Neon khi traffic tăng vọt.
// Neon của mỗi node chỉ nên nhận một số kết nối nhất định từ mỗi process.
const pgOpts = {
    ssl: { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 5000),
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 15000),
    keepAlive: true,
    application_name: `registration-${(process.env.NODE_NAME || 'CNTT').toUpperCase()}`,
};

// Mỗi tiến trình node đại diện ĐÚNG 1 khoa (CNTT | KT | CK)
const NODE_NAME = (process.env.NODE_NAME || 'CNTT').toUpperCase();

// Pool "chính" — chính là pool của node hiện tại. Controller dùng cái này.
const nodeUrlVar = `NODE_${NODE_NAME}_URL`;
const nodeConnectionString = process.env[nodeUrlVar];
if (!nodeConnectionString) {
    console.error(`❌ Thiếu ${nodeUrlVar} trong .env (NODE_NAME=${NODE_NAME})`);
}
const pool = nodeConnectionString
    ? new Pool({ connectionString: nodeConnectionString, ...pgOpts })
    : null;

// (Giữ lại các export cũ cho tương thích ngược, không ảnh hưởng)
const pools = {
    shared: process.env.SHARED_DB_URL
        ? new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts }) : null,
    cntt: process.env.NODE_CNTT_URL
        ? new Pool({ connectionString: process.env.NODE_CNTT_URL, ...pgOpts }) : null,
    kt: process.env.NODE_KT_URL
        ? new Pool({ connectionString: process.env.NODE_KT_URL, ...pgOpts }) : null,
    ck: process.env.NODE_CK_URL
        ? new Pool({ connectionString: process.env.NODE_CK_URL, ...pgOpts }) : null,
};

const nodePoolByKhoa = {
    CNTT: pools.cntt || pools.shared,
    KT: pools.kt || pools.shared,
    CK: pools.ck || pools.shared,
};

module.exports = {
    pool,          // ← cái controller cần
    NODE_NAME,     // ← cái controller cần
    pools,
    nodePoolByKhoa,
};