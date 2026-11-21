// config/db.js
const { Pool } = require('pg');

const sslEnabled = String(process.env.PG_SSL || 'true').toLowerCase() !== 'false';

// Giới hạn pool để tránh mở quá nhiều kết nối tới Neon khi traffic tăng vọt.
const pgOpts = {
    ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 5000),
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 15000),
    keepAlive: true,
    application_name: 'gateway',
};

// Gateway chỉ đọc/ghi Shared DB (tài khoản, sinh viên, đợt, môn, read-model).
// Dữ liệu lớp/sĩ số thuộc từng node khoa và được lấy qua HTTP Aggregator,
// nên KHÔNG mở pool tới 3 Node DB ở đây: pool thừa chỉ tốn kết nối Neon
// và khiến /api/health phụ thuộc DB mà Gateway không hề dùng.
const pools = {
    shared: process.env.SHARED_DB_URL
        ? new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts })
        : null,
};

module.exports = {
    pools,
};
