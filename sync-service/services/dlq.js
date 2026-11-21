// sync-service/services/dlq.js
// Dead Letter Queue cho Sync Consumer.
//
// Khi 1 event không xử lý được sau SYNC_MAX_RETRIES lần (hoặc lỗi không thể
// retry như JSON hỏng / sai schema), event được:
//   1) publish sang topic `<topic>.dlq` (giữ nguyên payload + metadata lỗi);
//   2) ghi 1 dòng vào bảng `dead_letter_event` trên Shared DB để đếm/audit.
// Sau khi cả 2 bước thành công, consumer mới commit offset để chạy tiếp.
// Nếu publish DLQ thất bại, lỗi được ném ra ngoài => KHÔNG commit offset,
// message sẽ được giao lại (at-least-once cho DLQ).

const { sharedPool } = require('../config/db');
const { getDlqTopic, publishEvent } = require('../config/kafka');

const MAX_ERROR_LENGTH = 4000;

function toEventId(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function toOffset(value) {
    if (value === null || value === undefined || value === '') return null;
    const text = String(value);
    return /^-?\d+$/.test(text) ? text : null;
}

function truncate(value, max = MAX_ERROR_LENGTH) {
    const text = value === null || value === undefined ? '' : String(value);
    return text.length > max ? `${text.slice(0, max)}...` : text;
}

// Body gửi lên Kafka DLQ: payload gốc + metadata chẩn đoán.
function buildDlqMessage({ event, raw, reason, error, meta = {} }) {
    const base = event && typeof event === 'object' ? event : {};
    const dlq = {
        reason: reason || 'UNKNOWN',
        error_message: error ? truncate(error.message || error) : null,
        attempts: Number(meta.attempts) || 0,
        source_topic: meta.topic || null,
        source_partition: meta.partition ?? null,
        source_offset: meta.offset === undefined || meta.offset === null ? null : String(meta.offset),
        consumer: meta.consumer || null,
        failed_at: meta.failedAt || new Date().toISOString(),
    };

    if (!event) {
        // JSON không parse được: giữ nguyên chuỗi gốc để còn điều tra/replay.
        dlq.raw_value = truncate(raw);
    }

    return { ...base, _dlq: dlq };
}

function buildDlqRecord({ topic, partition, message, event, reason, error, attempts, consumer, dlqTopic, payload }) {
    const ev = event && typeof event === 'object' ? event : {};
    return {
        source_topic: topic || '(unknown)',
        source_partition: Number.isInteger(partition) ? partition : null,
        source_offset: toOffset(message && message.offset),
        dlq_topic: dlqTopic,
        consumer: consumer || 'shared-db-sync',
        event_id: toEventId(ev.event_id),
        source_node: ev.source_node || ev.node || null,
        ma_sv: ev.ma_sv || null,
        ma_lhp: ev.ma_lhp || ev.ma_lop || null,
        event_type: ev.event_type || null,
        reason: reason || 'UNKNOWN',
        error_message: error ? truncate(error.message || error) : null,
        attempts: Number(attempts) || 0,
        payload: JSON.stringify(payload || {}),
        failed_at: new Date(),
    };
}

async function recordDlqEvent(record) {
    if (!sharedPool) return false;
    try {
        await sharedPool.query(`
            INSERT INTO dead_letter_event
                (source_topic, source_partition, source_offset, dlq_topic, consumer,
                 event_id, source_node, ma_sv, ma_lhp, event_type, reason,
                 error_message, attempts, payload, failed_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15)
            ON CONFLICT (source_topic, source_partition, source_offset, consumer) DO NOTHING
        `, [
            record.source_topic,
            record.source_partition,
            record.source_offset,
            record.dlq_topic,
            record.consumer,
            record.event_id,
            record.source_node,
            record.ma_sv,
            record.ma_lhp,
            record.event_type,
            record.reason,
            record.error_message,
            record.attempts,
            record.payload,
            record.failed_at,
        ]);
        return true;
    } catch (err) {
        // Ghi bảng lỗi không được làm mất event: message đã nằm an toàn ở topic DLQ.
        console.error(`[Sync][DLQ] Không ghi được dead_letter_event: ${err.message}`);
        return false;
    }
}

async function sendToDlq({ topic, partition, message, event, raw, reason, error, attempts, consumer }) {
    const failedAt = new Date().toISOString();
    const dlqTopic = getDlqTopic(topic);
    const payload = buildDlqMessage({
        event,
        raw,
        reason,
        error,
        meta: {
            attempts,
            topic,
            partition,
            offset: message && message.offset,
            consumer,
            failedAt,
        },
    });

    // Bước 1: publish DLQ. Ném lỗi nếu thất bại => consumer không commit offset.
    await publishEvent(dlqTopic, payload, event && (event.ma_sv || event.aggregate_id));

    // Bước 2: ghi nhận để đếm/audit. Không chặn việc commit nếu bảng lỗi.
    const record = buildDlqRecord({
        topic,
        partition,
        message,
        event,
        reason,
        error,
        attempts,
        consumer,
        dlqTopic,
        payload,
    });
    const recorded = await recordDlqEvent(record);

    return { dlqTopic, payload, recorded };
}

module.exports = {
    buildDlqMessage,
    buildDlqRecord,
    recordDlqEvent,
    sendToDlq,
};
