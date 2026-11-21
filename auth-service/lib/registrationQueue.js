// auth-service/lib/registrationQueue.js
// Hàng đợi yêu cầu đăng ký khi node quá tải / tạm thời không xử lý được.
//
// Thiết kế chống mất yêu cầu:
//   - Shared DB (registration_request) là nguồn sự thật -> rớt broker vẫn còn.
//   - Kafka/RabbitMQ chỉ là tín hiệu đánh thức worker (optional, lazy require).
//   - Worker tiêu thụ tuần tự, vẫn check slot bằng UPDATE ... WHERE con_lai > 0
//     ở tầng node nên không bao giờ vượt sĩ số.
//   - Dùng CHUNG idempotency key với luồng trực tiếp -> không ghi trùng.
const { randomUUID } = require('node:crypto');

const QUEUE_ENABLED = String(process.env.REGISTRATION_QUEUE_ENABLED || 'true').toLowerCase() !== 'false';
const TOPIC = process.env.REGISTRATION_REQUEST_TOPIC || 'registration-requests';

let notifier = null;
let notifierTried = false;

function getNotifier() {
    if (notifierTried) return notifier;
    notifierTried = true;
    if (!process.env.KAFKA_BOOTSTRAP_SERVERS) return null;
    try {
        const { Kafka } = require('kafkajs');
        const brokers = process.env.KAFKA_BOOTSTRAP_SERVERS.split(',').map(s => s.trim()).filter(Boolean);
        const kafka = new Kafka({
            clientId: process.env.KAFKA_CLIENT_ID || 'gateway-registration-queue',
            brokers,
            ssl: String(process.env.KAFKA_SSL).toLowerCase() === 'false' ? false : { rejectUnauthorized: false },
        });
        notifier = kafka.producer();
        notifier.connect().catch((err) => {
            console.warn(`[Queue] Kafka notifier không kết nối được (${err.message}); dùng polling.`);
            notifier = null;
        });
        return notifier;
    } catch (err) {
        console.warn(`[Queue] Không tải được kafkajs (${err.message}); hàng đợi vẫn chạy qua Shared DB.`);
        return null;
    }
}

async function enqueueRegistrationRequest(sharedPool, {
    idempotencyKey,
    maSv,
    maLop,
    maKhoa = null,
    hocKy = null,
    namHoc = null,
    requestType = 'REGISTER',
} = {}) {
    if (!sharedPool) throw new Error('Không có Shared DB để lưu hàng đợi.');
    if (!idempotencyKey || !maSv || !maLop) {
        throw new Error('Thiếu idempotencyKey/maSv/maLop khi đưa vào hàng đợi.');
    }

    const requestId = randomUUID();
    await sharedPool.query(`
        INSERT INTO registration_request
            (request_id, idempotency_key, ma_sv, ma_lop, ma_khoa, hoc_ky, nam_hoc, request_type)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (idempotency_key) DO NOTHING
    `, [requestId, idempotencyKey, maSv, maLop, maKhoa, hocKy, namHoc, requestType]);

    const { rows } = await sharedPool.query(
        'SELECT request_id, status FROM registration_request WHERE idempotency_key = $1',
        [idempotencyKey],
    );

    // Đánh thức worker (best-effort). Worker vẫn có polling định kỳ.
    const producer = getNotifier();
    if (producer) {
        try {
            await producer.send({
                topic: TOPIC,
                messages: [{ key: maSv, value: JSON.stringify({ requestId, maSv, maLop }) }],
            });
        } catch (err) {
            console.warn(`[Queue] Gửi tín hiệu Kafka lỗi (${err.message}); worker sẽ quét DB.`);
        }
    }

    return { requestId: rows[0].request_id, status: rows[0].status };
}

async function getRegistrationRequest(sharedPool, requestId, maSv) {
    const { rows } = await sharedPool.query(`
        SELECT request_id, status, ma_lop, response, error, attempts, created_at, updated_at
        FROM registration_request
        WHERE request_id = $1 AND ma_sv = $2
    `, [requestId, maSv]);
    return rows[0] || null;
}

function isQueueableWriteError(err) {
    if (!err) return false;
    if (['SERVICE_BUSY', 'UPSTREAM_UNAVAILABLE', 'UPSTREAM_TIMEOUT', 'SERVICE_UNAVAILABLE'].includes(err.code)) {
        return true;
    }
    return Number(err.status) >= 500;
}

module.exports = {
    QUEUE_ENABLED,
    enqueueRegistrationRequest,
    getRegistrationRequest,
    isQueueableWriteError,
};
