// registration-service/services/outboxPublisher.js
// Outbox Pattern: quét bảng outbox_event trong Node DB và publish lên Kafka.
// - Chạy trong transaction với FOR UPDATE SKIP LOCKED => an toàn khi có nhiều instance.
// - Chỉ đánh dấu SENT sau khi Kafka nhận message.
// - Nếu Kafka lỗi, transaction rollback => event vẫn PENDING và được thử lại.
const { pool, NODE_NAME } = require('../config/db');
const { isKafkaEnabled, publishEvent, topicForNode } = require('../config/kafka');

const POLL_INTERVAL_MS = Math.max(500, Number(process.env.OUTBOX_POLL_INTERVAL_MS || 2000));
const BATCH_SIZE = Math.max(1, Number(process.env.OUTBOX_BATCH_SIZE || 50));
// Chỉ instance leader được publish outbox; các instance phụ giữ event PENDING.
const ENABLED = String(process.env.BACKGROUND_JOBS_ENABLED || 'true').toLowerCase() !== 'false';

let timer = null;
let stopped = false;
let running = false;

function parsePayload(rawPayload) {
    if (rawPayload == null) return {};
    if (typeof rawPayload === 'string') {
        try {
            return JSON.parse(rawPayload);
        } catch {
            return {};
        }
    }
    return rawPayload;
}

function buildMessage(row) {
    const payload = parsePayload(row.payload);
    return {
        // Dữ liệu nghiệp vụ (flatten để consumer dễ đọc).
        ...payload,
        // Metadata để consumer dedupe / xử lý out-of-order (luôn thắng payload).
        event_id: Number(row.id),
        event_type: row.event_type,
        aggregate_type: row.aggregate_type,
        aggregate_id: row.aggregate_id,
        source_node: NODE_NAME,
        occurred_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    };
}

async function publishPendingBatch() {
    if (stopped || running || !isKafkaEnabled() || !pool) return;
    running = true;

    // pool.connect() có thể reject (DB mất kết nối, pool đóng...). Phải nằm
    // trong try để không biến thành unhandledRejection làm chết process.
    let client = null;
    try {
        client = await pool.connect();
        await client.query('BEGIN');

        const { rows } = await client.query(`
            SELECT id, aggregate_type, aggregate_id, event_type, payload, created_at
            FROM outbox_event
            WHERE trang_thai = 'PENDING'
            ORDER BY id
            LIMIT $1
            FOR UPDATE SKIP LOCKED
        `, [BATCH_SIZE]);

        if (rows.length === 0) {
            await client.query('COMMIT');
            return;
        }

        const topic = topicForNode(NODE_NAME);
        for (const row of rows) {
            const message = buildMessage(row);
            // Key theo ma_sv để mọi event của cùng sinh viên vào cùng partition (giữ thứ tự).
            await publishEvent(topic, message, message.ma_sv || message.aggregate_id);
            await client.query(`
                UPDATE outbox_event
                SET trang_thai = 'SENT', sent_at = CURRENT_TIMESTAMP
                WHERE id = $1
            `, [row.id]);
        }

        await client.query('COMMIT');
        console.log(`[Outbox] ${NODE_NAME}: đã publish ${rows.length} event lên ${topic}`);
    } catch (err) {
        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }
        console.error(`[Outbox] ${NODE_NAME}: publish lỗi, sẽ thử lại:`, err.message);
    } finally {
        if (client) {
            try {
                client.release();
            } catch (err) {
                console.error(`[Outbox] ${NODE_NAME}: release connection lỗi:`, err.message);
            }
        }
        running = false;
    }
}

function scheduleNext() {
    if (stopped) return;
    timer = setTimeout(() => {
        // .finally() đảm bảo luôn lên lịch lại, kể cả khi publishPendingBatch
        // ném lỗi ngoài dự kiến. .catch() là chốt cuối để không có
        // unhandledRejection nào thoát ra khỏi background job.
        publishPendingBatch()
            .catch(err => {
                console.error(`[Outbox] ${NODE_NAME}: lỗi không mong đợi:`, err);
            })
            .finally(() => scheduleNext());
    }, POLL_INTERVAL_MS);
    // Không giữ event loop sống chỉ vì timer này.
    if (typeof timer.unref === 'function') timer.unref();
}

function startOutboxPublisher() {
    if (stopped) return;
    if (!ENABLED) {
        console.warn(`[Outbox] ${NODE_NAME}: đang tắt (BACKGROUND_JOBS_ENABLED=false).`);
        return;
    }
    if (!isKafkaEnabled()) {
        console.warn(`[Outbox] ${NODE_NAME}: Kafka chưa cấu hình, outbox sẽ giữ PENDING (không mất dữ liệu).`);
        return;
    }
    if (!pool) {
        console.warn(`[Outbox] ${NODE_NAME}: chưa có Node DB, bỏ qua Outbox Publisher.`);
        return;
    }
    console.log(`[Outbox] ${NODE_NAME}: bắt đầu quét outbox mỗi ${POLL_INTERVAL_MS}ms (batch ${BATCH_SIZE}).`);
    scheduleNext();
}

async function stopOutboxPublisher() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    // Chờ batch hiện tại (nếu có) kết thúc tối đa ~5s.
    for (let i = 0; i < 50 && running; i += 1) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

module.exports = {
    startOutboxPublisher,
    stopOutboxPublisher,
    publishPendingBatch,
};
