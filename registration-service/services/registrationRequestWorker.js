// registration-service/services/registrationRequestWorker.js
// Worker tiêu thụ hàng đợi yêu cầu đăng ký (registration_request).
// - Chạy tuần tự (mặc định 1 request/đợt) để bảo toàn yêu cầu khi quá tải.
// - Vẫn gọi node thật, nên slot được chặn bởi UPDATE ... WHERE si_so_con_lai > 0.
// - Dùng lại idempotency key của gateway -> retry không ghi trùng.
// - Shared DB là nguồn sự thật: không cần Kafka vẫn chạy được.
const { createNodeClient } = require('../../auth-service/lib/nodeClient');
const { pools } = require('../config/db');

const ENABLED = String(process.env.REGISTRATION_QUEUE_WORKER_ENABLED || 'false').toLowerCase() === 'true';
const POLL_MS = Math.max(500, Number(process.env.REGISTRATION_QUEUE_POLL_MS || 1000));
const BATCH_SIZE = Math.max(1, Number(process.env.REGISTRATION_QUEUE_BATCH_SIZE || 1));
const MAX_ATTEMPTS = Math.max(1, Number(process.env.REGISTRATION_QUEUE_MAX_ATTEMPTS || 20));
const REG_PATH = '/api/registration';
const KAFKA_CONFIGURED = Boolean(process.env.KAFKA_BOOTSTRAP_SERVERS);
const MODE = String(process.env.SHARED_SYNC_MODE || (KAFKA_CONFIGURED ? 'kafka' : 'sync')).toLowerCase();
const DIRECT_SYNC = MODE === 'sync' || MODE === 'dual';

const parseUrls = (value, fallback) => String(value || fallback)
    .split(',').map(s => s.trim()).filter(Boolean);

const nodeClient = createNodeClient({
    nodes: {
        CNTT: parseUrls(process.env.NODE_CNTT_URLS_INTERNAL || process.env.NODE_CNTT_URL_INTERNAL, 'http://localhost:3001'),
        KT: parseUrls(process.env.NODE_KT_URLS_INTERNAL || process.env.NODE_KT_URL_INTERNAL, 'http://localhost:3002'),
        CK: parseUrls(process.env.NODE_CK_URLS_INTERNAL || process.env.NODE_CK_URL_INTERNAL, 'http://localhost:3003'),
    },
});

let timer = null;
let stopped = false;
let running = false;
let migrationMissing = false;

function nextAttemptDelay(attempts) {
    return Math.min(60000, 1000 * (2 ** Math.max(0, attempts - 1)));
}

async function claimBatch() {
    const { rows } = await pools.shared.query(`
        UPDATE registration_request
        SET status = 'PROCESSING', locked_at = CURRENT_TIMESTAMP, attempts = attempts + 1
        WHERE request_id IN (
            SELECT request_id FROM registration_request
            WHERE status = 'QUEUED' AND next_attempt_at <= CURRENT_TIMESTAMP
            ORDER BY created_at
            LIMIT $1
            FOR UPDATE SKIP LOCKED
        )
        RETURNING request_id, idempotency_key, ma_sv, ma_lop, ma_khoa, request_type, attempts
    `, [BATCH_SIZE]);
    return rows;
}

async function syncProjection(row) {
    if (!DIRECT_SYNC) return;
    await pools.shared.query(`
        INSERT INTO dang_ky_hoc_phan (ma_sv, ma_lhp, ma_mon, ngay_dang_ky, trang_thai)
        VALUES ($1, $2, NULL, CURRENT_TIMESTAMP, 'PENDING')
        ON CONFLICT (ma_sv, ma_lhp) DO UPDATE
        SET trang_thai = EXCLUDED.trang_thai, synced_at = CURRENT_TIMESTAMP
        WHERE NOT (dang_ky_hoc_phan.trang_thai = 'CONFIRMED')
    `, [row.ma_sv, row.ma_lop]);
}

async function processOne(row) {
    try {
        if (row.request_type !== 'REGISTER') {
            throw new Error(`Loại yêu cầu ${row.request_type} chưa được worker hỗ trợ.`);
        }
        const node = String(row.ma_khoa || '').toUpperCase();
        if (!['CNTT', 'KT', 'CK'].includes(node)) {
            throw new Error(`Không xác định được node cho khoa ${row.ma_khoa}.`);
        }

        const result = await nodeClient.callNode(node, `${REG_PATH}/register`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-ma-sv': row.ma_sv,
                'x-idempotency-key': row.idempotency_key,
            },
            body: JSON.stringify({ ma_lop: row.ma_lop }),
        });

        await syncProjection(row);
        await pools.shared.query(`
            UPDATE registration_request
            SET status = 'SUCCEEDED', response = $2::jsonb, error = NULL,
                locked_at = NULL, updated_at = CURRENT_TIMESTAMP
            WHERE request_id = $1
        `, [row.request_id, JSON.stringify(result || {})]);
        console.log(`[RegQueue] ${row.request_id} thành công (${row.ma_sv}/${row.ma_lop})`);
    } catch (err) {
        const exhausted = row.attempts >= MAX_ATTEMPTS;
        const delay = nextAttemptDelay(row.attempts);
        await pools.shared.query(`
            UPDATE registration_request
            SET status = $2, error = $3, locked_at = NULL,
                next_attempt_at = CURRENT_TIMESTAMP + ($4::numeric * INTERVAL '1 millisecond'),
                updated_at = CURRENT_TIMESTAMP
            WHERE request_id = $1
        `, [
            row.request_id,
            exhausted ? 'FAILED' : 'QUEUED',
            `${err.code || 'ERROR'}: ${err.message}`.slice(0, 1000),
            exhausted ? 0 : delay,
        ]);
        console.warn(`[RegQueue] ${row.request_id} lỗi lần ${row.attempts}: ${err.message}`);
    }
}

async function processBatch() {
    if (running || stopped || !pools.shared) return;
    running = true;
    try {
        const rows = await claimBatch();
        // Tuần tự theo đúng thứ tự tạo (BATCH_SIZE mặc định = 1).
        for (const row of rows) {
            if (stopped) break;
            await processOne(row);
        }
    } catch (err) {
        if (err?.code === '42P01' && String(err.message).includes('registration_request')) {
            // Chưa chạy migrate:shared. Dừng worker thay vì log lỗi mỗi giây.
            if (!migrationMissing) {
                console.error(
                    '[RegQueue] thiếu bảng registration_request. '
                    + 'Chạy `npm run migrate:shared` rồi restart worker.'
                );
                migrationMissing = true;
            }
            stopRegistrationRequestWorker();
        } else {
            console.error('[RegQueue] lỗi không mong đợi:', err.message);
        }
    } finally {
        running = false;
    }
}

function scheduleNext() {
    if (stopped) return;
    timer = setTimeout(() => {
        processBatch().catch(() => {}).finally(scheduleNext);
    }, POLL_MS);
    if (timer.unref) timer.unref();
}

function startRegistrationRequestWorker() {
    if (!ENABLED) {
        console.warn('[RegQueue] đang tắt (REGISTRATION_QUEUE_WORKER_ENABLED=false).');
        return;
    }
    if (!pools.shared) {
        console.warn('[RegQueue] thiếu SHARED_DB_URL, không khởi động được.');
        return;
    }
    stopped = false;
    migrationMissing = false;
    console.log(`[RegQueue] worker chạy mỗi ${POLL_MS}ms, batch=${BATCH_SIZE}, maxAttempts=${MAX_ATTEMPTS}`);
    processBatch().catch(() => {}).finally(scheduleNext);
}

function stopRegistrationRequestWorker() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
}

module.exports = {
    ENABLED,
    startRegistrationRequestWorker,
    stopRegistrationRequestWorker,
    processBatch,
    claimBatch,
    nextAttemptDelay,
};
