// sync-service/config/env.js
// Nạp .env theo thứ tự: sync-service/.env -> root/.env.
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const candidates = [
    path.join(__dirname, '../.env'),
    path.join(__dirname, '../../.env'),
];

for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
        dotenv.config({ path: candidate });
        break;
    }
}

module.exports = {};
