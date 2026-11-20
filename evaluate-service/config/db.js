const { Pool } = require('pg');

const sslEnabled = String(process.env.PG_SSL || 'true').toLowerCase() !== 'false';

const pgOptions = {
    ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 5000),
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 15000),
    keepAlive: true,
    application_name: 'evaluate-service',
};

function createPool(connectionString, name) {
    if (!connectionString) {
        console.error(`[evaluate-service] Thiếu cấu hình kết nối ${name}.`);
        return null;
    }

    return new Pool({ connectionString, ...pgOptions });
}

const pools = {
    shared: createPool(process.env.SHARED_DB_URL, 'SHARED_DB_URL'),
    cntt: createPool(process.env.NODE_CNTT_URL, 'NODE_CNTT_URL'),
    kt: createPool(process.env.NODE_KT_URL, 'NODE_KT_URL'),
    ck: createPool(process.env.NODE_CK_URL, 'NODE_CK_URL'),
};

module.exports = { pools };
