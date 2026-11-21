// sync-service/services/syncConsumer.js
// Kafka consumer: đọc sự kiện từ các topic node-*-events và ghi vào Shared DB.
//
// - autoCommit: false => chỉ commit offset SAU khi transaction DB thành công.
// - Lỗi tạm thời: retry vài lần với exponential backoff.
// - Hết lượt retry hoặc message hỏng: publish sang <topic>.dlq rồi commit để
//   không kẹt partition (xem services/dlq.js).
const { sharedPool } = require('../config/db');
const {
    createConsumer,
    disconnectProducer,
    getSyncTopics,
    isKafkaEnabled,
} = require('../config/kafka');
const { handleRegistrationEvent } = require('./registrationProjection');
const { sendToDlq } = require('./dlq');

const CONSUMER_NAME = process.env.KAFKA_CONSUMER_NAME || 'shared-db-sync';
const MAX_RETRIES = Math.max(1, Number(process.env.SYNC_MAX_RETRIES || 5));
const RETRY_BASE_MS = Math.max(100, Number(process.env.SYNC_RETRY_BASE_MS || 500));
const RESTART_DELAY_MS = Math.max(1000, Number(process.env.SYNC_RESTART_DELAY_MS || 5000));

let consumer = null;
let running = false;
let stopping = false;
let restartTimer = null;

const stats = {
    processed: 0,
    applied: 0,
    duplicates: 0,
    invalid: 0,
    failed: 0,
    dlq: 0,
    lastEventAt: null,
    lastDlqAt: null,
    lastError: null,
    startedAt: null,
};

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function topicLabel(topic) {
    return topic || '(unknown)';
}

async function withRetry(fn) {
    let lastError;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            // Ghi lại số lần đã thử để DLQ biết đây là lỗi hết lượt hay lỗi cứng.
            err.attempts = attempt;
            if (err.retryable === false || attempt === MAX_RETRIES) break;
            const delay = RETRY_BASE_MS * (2 ** (attempt - 1));
            console.warn(
                `[Sync] Xử lý lỗi (lần ${attempt}/${MAX_RETRIES}), thử lại sau ${delay}ms: ${err.message}`
            );
            await sleep(delay);
        }
    }
    throw lastError;
}

function nextOffset(message) {
    return String(Number(message.offset) + 1);
}

async function commitOffset(topic, partition, message) {
    await consumer.commitOffsets([{ topic, partition, offset: nextOffset(message) }]);
}

// Đẩy event hỏng sang <topic>.dlq + ghi bảng dead_letter_event.
// Nếu publish DLQ lỗi thì ném ra ngoài => processMessage không commit offset.
async function handleDeadLetter({ topic, partition, message, event, raw, reason, error, attempts }) {
    const result = await sendToDlq({
        topic,
        partition,
        message,
        event,
        raw,
        reason,
        error,
        attempts,
        consumer: CONSUMER_NAME,
    });

    stats.dlq += 1;
    stats.lastDlqAt = new Date().toISOString();
    stats.lastError = `DLQ ${reason}: ${error ? error.message : 'message không hợp lệ'}`;
    console.error(
        `[Sync][DLQ] ${topicLabel(topic)}#${message.offset} -> ${result.dlqTopic} (${reason})`
    );
    return result;
}

async function processMessage({ topic, partition, message }) {
    const raw = message.value ? message.value.toString() : '';
    if (!raw) {
        await commitOffset(topic, partition, message);
        return;
    }

    let event;
    try {
        event = JSON.parse(raw);
    } catch (err) {
        stats.invalid += 1;
        // JSON rác không thể retry: đưa vào DLQ để giữ nguyên payload điều tra.
        await handleDeadLetter({
            topic,
            partition,
            message,
            event: null,
            raw,
            reason: 'INVALID_JSON',
            error: err,
            attempts: 0,
        });
        await commitOffset(topic, partition, message);
        return;
    }

    stats.lastEventAt = new Date().toISOString();

    let result;
    try {
        result = await withRetry(() =>
            handleRegistrationEvent(sharedPool, event, { consumer: CONSUMER_NAME })
        );
    } catch (err) {
        // Đã retry đủ SYNC_MAX_RETRIES (hoặc lỗi không retryable):
        // chuyển sang DLQ thay vì để 1 event chặn cả partition.
        const reason = err.code === 'INVALID_EVENT'
            ? 'INVALID_EVENT'
            : (err.retryable === false ? 'NON_RETRYABLE' : 'MAX_RETRIES');

        if (reason === 'INVALID_EVENT') stats.invalid += 1;
        else stats.failed += 1;

        try {
            await handleDeadLetter({
                topic,
                partition,
                message,
                event,
                raw,
                reason,
                error: err,
                attempts: err.attempts || MAX_RETRIES,
            });
        } catch (dlqErr) {
            stats.lastError = `Không publish được DLQ: ${dlqErr.message}`;
            // Không commit: Kafka giao lại message để thử DLQ lần nữa.
            throw dlqErr;
        }

        await commitOffset(topic, partition, message);
        return;
    }

    // DB đã commit thành công. Commit offset có thể lỗi mạng; khi đó ném ra để
    // consumer restart, event sẽ được giao lại và bị processed_event dedupe.
    stats.processed += 1;
    if (result.applied) {
        stats.applied += 1;
        console.log(
            `[Sync] ${topicLabel(topic)}#${message.offset} `
            + `${event.event_type || '?'} ${result.event.ma_sv}/${result.event.ma_lhp} -> ${result.event.trang_thai}`
        );
    } else {
        stats.duplicates += 1;
        console.log(
            `[Sync] Bỏ qua event trùng ${event.event_type || '?'} `
            + `#${event.event_id} (${result.event.ma_sv}/${result.event.ma_lhp})`
        );
    }

    await commitOffset(topic, partition, message);
}

async function startSyncConsumer() {
    if (stopping) return;
    if (!isKafkaEnabled()) {
        console.warn('[Sync] Kafka chưa cấu hình — Sync Consumer không chạy.');
        return;
    }
    if (!sharedPool) {
        throw new Error('Thiếu SHARED_DB_URL — không thể đồng bộ Shared DB.');
    }
    if (running) return;

    try {
        consumer = createConsumer();
        await consumer.connect();

        const topics = getSyncTopics();
        await consumer.subscribe({
            topics,
            fromBeginning: String(process.env.KAFKA_FROM_BEGINNING || 'true').toLowerCase() === 'true',
        });

        running = true;
        stats.startedAt = new Date().toISOString();
        console.log(`[Sync] Consumer "${CONSUMER_NAME}" đang nghe topics: ${topics.join(', ')}`);

        consumer.run({
            autoCommit: false,
            eachMessage: processMessage,
        }).catch(err => {
            running = false;
            stats.lastError = err.message;
            console.error('[Sync] Consumer dừng do lỗi:', err.message);
            const failedConsumer = consumer;
            consumer = null;
            if (failedConsumer) failedConsumer.disconnect().catch(() => {});
            scheduleRestart();
        });
    } catch (err) {
        running = false;
        stats.lastError = err.message;
        const failedConsumer = consumer;
        consumer = null;
        if (failedConsumer) failedConsumer.disconnect().catch(() => {});
        console.error('[Sync] Không thể khởi động consumer:', err.message);
        scheduleRestart();
    }
}

function scheduleRestart() {
    if (stopping || restartTimer) return;
    console.log(`[Sync] Thử khởi động lại consumer sau ${RESTART_DELAY_MS}ms...`);
    restartTimer = setTimeout(() => {
        restartTimer = null;
        startSyncConsumer().catch(err => {
            console.error('[Sync] Khởi động lại thất bại:', err.message);
            scheduleRestart();
        });
    }, RESTART_DELAY_MS);
    if (typeof restartTimer.unref === 'function') restartTimer.unref();
}

async function stopSyncConsumer() {
    stopping = true;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    if (consumer) {
        await consumer.disconnect().catch(() => {});
        consumer = null;
    }
    await disconnectProducer();
    running = false;
}

function getSyncStats() {
    return {
        running,
        consumerName: CONSUMER_NAME,
        topics: isKafkaEnabled() ? getSyncTopics() : [],
        ...stats,
    };
}

module.exports = {
    startSyncConsumer,
    stopSyncConsumer,
    getSyncStats,
};
