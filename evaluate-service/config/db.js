const { Pool } = require('pg');

const pgOptions = { ssl: { rejectUnauthorized: false } };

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
