// config/db.js
const { Pool } = require('pg');

const pgOpts = { ssl: { rejectUnauthorized: false } };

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
