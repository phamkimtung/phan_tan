// registration-service/queueWorker.js
// Process chuyên trách tiêu thụ registration_request. Tách riêng để worker
// vẫn chạy khi node khoa đang restart — đây là ý nghĩa của hàng đợi bền bỉ.
// Chạy: npm run start:reg-queue
const fs = require('fs');
const path = require('path');

for (const candidate of [
    path.join(__dirname, 'node_modules'),
    path.join(__dirname, '../auth-service/node_modules'),
    path.join(__dirname, '../node_modules'),
]) {
    if (fs.existsSync(candidate)) module.paths.push(candidate);
}

const dotenv = require('dotenv');
for (const envPath of [path.join(__dirname, '../.env'), path.join(__dirname, '.env')]) {
    if (fs.existsSync(envPath)) dotenv.config({ path: envPath });
}

const {
    startRegistrationRequestWorker,
    stopRegistrationRequestWorker,
} = require('./services/registrationRequestWorker');

// Timer trong worker được unref() để không chặn process của node server.
// Ở process chuyên trách này ta giữ 1 handle sống cho đến khi nhận tín hiệu tắt.
const keepAlive = setInterval(() => {}, 60_000);

let stopping = false;
async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    clearInterval(keepAlive);
    stopRegistrationRequestWorker();
    console.log(`[RegQueue] nhận ${signal}, đang dừng worker.`);
    process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

startRegistrationRequestWorker();
