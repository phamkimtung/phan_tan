// registration-service/services/outboxPublisher.js
// Outbox Pattern: quét bảng outbox_event trong Node DB và publish lên Kafka.
// - Chạy trong transaction với FOR UPDATE SKIP LOCKED => an toàn khi có nhiều instance.
// - Chỉ đánh dấu SENT sau khi Kafka nhận message.
// - Nếu Kafka lỗi, transaction rollback => event vẫn PENDING và được thử lại.
const { pool, NODE_NAME } = require('../config/db');
const { isKafkaEnabled, publishEvent, topicForNode } = require('../config/kafka');
const { cleanupOutbox } = require('./outboxCleanup');

const POLL_INTERVAL_MS = Math.max(500, Number(process.env.OUTBOX_POLL_INTERVAL_MS || 2000));
const BATCH_SIZE = Math.max(1, Number(process.env.OUTBOX_BATCH_SIZE || 50));
// Chỉ instance leader được publish outbox; các instance phụ giữ event PENDING.
const ENABLED = String(process.env.BACKGROUND_JOBS_ENABLED || 'true').toLowerCase() !== 'false';

// Cấu hình dọn dẹp Outbox
const CLEANUP_ENABLED = String(process.env.OUTBOX_CLEANUP_ENABLED || 'true').toLowerCase() !== 'false';
const CLEANUP_INTERVAL_MS = Math.max(
    60000,
    Number(process.env.OUTBOX_CLEANUP_INTERVAL_MS || 6 * 60 * 60 * 1000)
);

let timer = null;
let cleanupTimer = null;
let cleaning = false;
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

// Chỉ instance leader được publish outbox
const ENABLED = String(
    process.env.BACKGROUND_JOBS_ENABLED || 'true'
).toLowerCase() !== 'false';

// Cấu hình cleanup
const CLEANUP_ENABLED = String(
    process.env.OUTBOX_CLEANUP_ENABLED || 'true'
).toLowerCase() !== 'false';

const CLEANUP_INTERVAL_MS = Math.max(
    60000,
    Number(process.env.OUTBOX_CLEANUP_INTERVAL_MS || 6 * 60 * 60 * 1000)
);


// ==========================================
// 1. OUTBOX PUBLISHER
// ==========================================
function startOutboxPublisher() {
    // Giữ toàn bộ logic publish Kafka của theanh
}


// ==========================================
// 2. OUTBOX CLEANUP
// ==========================================
async function runCleanup() {
    if (stopped || cleaning || !pool || !CLEANUP_ENABLED) return;

    cleaning = true;

    try {
        await cleanupOutbox(pool);
    } catch (err) {
        console.error(
            `[OutboxCleanup] ${NODE_NAME}: dọn outbox lỗi, sẽ thử lại:`,
            err.message
        );
    } finally {
        cleaning = false;
    }
}


// ==========================================
// 3. CLEANUP LOOP
// ==========================================
function startCleanupLoop() {
    // Giữ toàn bộ logic startCleanupLoop của main
}
        return;
    }

    // Chạy ngay một lần lúc khởi động rồi lặp theo chu kỳ.
    runCleanup();
    cleanupTimer = setInterval(() => {
        runCleanup();
    }, CLEANUP_INTERVAL_MS);
    if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();
    console.log(
        `[OutboxCleanup] ${NODE_NAME}: dọn event SENT mỗi ${CLEANUP_INTERVAL_MS}ms `
        + `(giữ ${process.env.OUTBOX_RETENTION_DAYS || 7} ngày).`
    );
}

function startOutboxPublisher() {
    if (stopped) return;
    if (!pool) {
        console.warn(`[Outbox] ${NODE_NAME}: chưa có Node DB, bỏ qua Outbox Publisher.`);
        return;
    }
    // Cleanup chạy độc lập với Kafka: event SENT cũ vẫn nên được dọn.
    startCleanupLoop();
    if (!isKafkaEnabled()) {
        console.warn(`[Outbox] ${NODE_NAME}: Kafka chưa cấu hình, outbox sẽ giữ PENDING (không mất dữ liệu).`);
        return;
    }
    console.log(`[Outbox] ${NODE_NAME}: bắt đầu quét outbox mỗi ${POLL_INTERVAL_MS}ms (batch ${BATCH_SIZE}).`);
    scheduleNext();
}

async function stopOutboxPublisher() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (cleanupTimer) clearInterval(cleanupTimer);
    cleanupTimer = null;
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
