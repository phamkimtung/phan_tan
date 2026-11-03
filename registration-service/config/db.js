// registration-service/config/db.js
const fs = require('fs');
const path = require('path');
const candidateModules = [
    path.join(__dirname, '../node_modules'),
    path.join(__dirname, '../../auth-service/node_modules'),
    path.join(__dirname, '../../../node_modules'),
];
for (const p of candidateModules) {
    if (fs.existsSync(p)) module.paths.push(p);
}

const { Pool } = require('pg');

const pgOpts = { ssl: { rejectUnauthorized: false } };

const pools = {
    shared: process.env.SHARED_DB_URL ? new Pool({ connectionString: process.env.SHARED_DB_URL, ...pgOpts }) : null,
    cntt: process.env.NODE_CNTT_URL ? new Pool({ connectionString: process.env.NODE_CNTT_URL, ...pgOpts }) : null,
    kt: process.env.NODE_KT_URL ? new Pool({ connectionString: process.env.NODE_KT_URL, ...pgOpts }) : null,
    ck: process.env.NODE_CK_URL ? new Pool({ connectionString: process.env.NODE_CK_URL, ...pgOpts }) : null,
};

// Map mã khoa -> pool node DB tương ứng
const nodePoolByKhoa = {
    CNTT: pools.cntt || pools.shared,
    KT: pools.kt || pools.shared,
    CK: pools.ck || pools.shared,
};

module.exports = {
    pools,
    nodePoolByKhoa,
};
