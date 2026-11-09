// config/db.js
const { Pool } = require('pg');

// Giới hạn pool để tránh mở quá nhiều kết nối tới Neon khi traffic tăng vọt.
const pgOpts = {
    ssl: { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 5000),
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 15000),
    keepAlive: true,
    application_name: 'gateway',
};

const pools = {
    shared: new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts }),
    cntt: process.env.NODE_CNTT_URL ? new Pool({ connectionString: process.env.NODE_CNTT_URL, ...pgOpts }) : null,
    kt: process.env.NODE_KT_URL ? new Pool({ connectionString: process.env.NODE_KT_URL, ...pgOpts }) : null,
    ck: process.env.NODE_CK_URL ? new Pool({ connectionString: process.env.NODE_CK_URL, ...pgOpts }) : null,
};

// Map mã khoa -> node DB pool
const nodePoolByKhoa = {
    CNTT: pools.cntt,
    KT: pools.kt,
    CK: pools.ck,
};

module.exports = {
    pools,
    nodePoolByKhoa,
};
