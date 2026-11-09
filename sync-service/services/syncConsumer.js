// sync-service/services/syncConsumer.js
// Kafka consumer: đọc sự kiện từ các topic node-*-events và ghi vào Shared DB.
//
// - autoCommit: false => chỉ commit offset SAU khi transaction DB thành công.
// - Lỗi tạm thời: retry vài lần với exponential backoff.
// - Message hỏng (JSON không hợp lệ): log rồi commit để không kẹt partition.
const { sharedPool } = require('../config/db');
const { createConsumer, getSyncTopics, isKafkaEnabled } = require('../config/kafka');
const { handleRegistrationEvent } = require('./registrationProjection');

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
    lastEventAt: null,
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

async function processMessage({ topic, partition, message }) {
    const raw = message.value ? message.value.toString() : '';
    if (!raw) {
        await consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
        return;
    }

    let event;
    try {
        event = JSON.parse(raw);
    } catch (err) {
        stats.invalid += 1;
        stats.lastError = `JSON không hợp lệ tại ${topicLabel(topic)} offset ${message.offset}: ${err.message}`;
        console.error(`[Sync][INVALID] ${stats.lastError}`);
        // Message rác không thể sửa -> commit để tránh kẹt partition.
        await consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
        return;
    }

    stats.lastEventAt = new Date().toISOString();

    try {
        const result = await withRetry(() =>
            handleRegistrationEvent(sharedPool, event, { consumer: CONSUMER_NAME })
        );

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

        await consumer.commitOffsets([{
            topic,
            partition,
            offset: String(Number(message.offset) + 1),
        }]);
    } catch (err) {
        if (err.code === 'INVALID_EVENT') {
            stats.invalid += 1;
            stats.lastError = err.message;
            console.error(`[Sync][INVALID] ${topicLabel(topic)}#${message.offset}: ${err.message}`);
            // Event sai schema: commit để không kẹt partition.
            await consumer.commitOffsets([{
                topic,
                partition,
                offset: String(Number(message.offset) + 1),
            }]);
            return;
        }

        stats.failed += 1;
        stats.lastError = err.message;
        // Không commit -> Kafka sẽ giao lại message sau khi consumer restart.
        throw err;
    }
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
