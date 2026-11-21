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

const sslEnabled = String(process.env.PG_SSL || 'true').toLowerCase() !== 'false';

// Giới hạn pool để tránh "connection storm" lên Neon khi traffic tăng vọt.
// Neon của mỗi node chỉ nên nhận một số kết nối nhất định từ mỗi process.
const pgOpts = {
    ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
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

// Mỗi process node CHỈ sở hữu DB của chính nó. Node không query Shared DB
// hay DB của khoa khác, nên không tạo pool cho chúng: mỗi pool thừa là
// thêm kết nối treo lên Neon (3 node × 4 pool × 10 conn = rất dễ chạm
// giới hạn kết nối của gói Neon).
module.exports = {
    pool,          // ← pool DB của node hiện tại
    NODE_NAME,
};
