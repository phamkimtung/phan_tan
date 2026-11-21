// sync-service/tests/dlq.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDlqMessage, buildDlqRecord } = require('../services/dlq');
const { getDlqTopic } = require('../config/kafka');

test('DLQ topic mặc định là <topic>.dlq', () => {
    const suffix = process.env.KAFKA_DLQ_TOPIC_SUFFIX || '.dlq';
    assert.equal(getDlqTopic('node-cntt-events'), `node-cntt-events${suffix}`);
});

test('buildDlqMessage giữ payload gốc và thêm metadata lỗi', () => {
    const message = buildDlqMessage({
        event: {
            event_id: 42,
            event_type: 'COURSE_HELD',
            ma_sv: 'SV001',
            ma_lop: 'CNTT01',
        },
        reason: 'MAX_RETRIES',
        error: new Error('DB timeout'),
        meta: {
            attempts: 5,
            topic: 'node-cntt-events',
            partition: 1,
            offset: '100',
            consumer: 'shared-db-sync',
            failedAt: '2026-11-19T00:00:00.000Z',
        },
    });

    assert.equal(message.ma_sv, 'SV001');
    assert.equal(message._dlq.reason, 'MAX_RETRIES');
    assert.equal(message._dlq.error_message, 'DB timeout');
    assert.equal(message._dlq.attempts, 5);
    assert.equal(message._dlq.source_topic, 'node-cntt-events');
    assert.equal(message._dlq.source_partition, 1);
    assert.equal(message._dlq.source_offset, '100');
    assert.equal(message._dlq.failed_at, '2026-11-19T00:00:00.000Z');
});

test('buildDlqMessage giữ nguyên chuỗi gốc khi JSON không hợp lệ', () => {
    const message = buildDlqMessage({
        event: null,
        raw: '{not-json',
        reason: 'INVALID_JSON',
        error: new Error('Unexpected token'),
        meta: { topic: 'node-kt-events', offset: '5' },
    });

    assert.equal(message._dlq.reason, 'INVALID_JSON');
    assert.equal(message._dlq.raw_value, '{not-json');
});

test('buildDlqRecord map đúng cột bảng dead_letter_event', () => {
    const record = buildDlqRecord({
        topic: 'node-ck-events',
        partition: 0,
        message: { offset: '15' },
        event: {
            event_id: 7,
            event_type: 'COURSE_CANCELLED',
            source_node: 'CK',
            ma_sv: 'SV007',
            ma_lop: 'CK01',
        },
        reason: 'INVALID_EVENT',
        error: new Error('Sự kiện thiếu ma_sv.'),
        attempts: 1,
        consumer: 'shared-db-sync',
        dlqTopic: 'node-ck-events.dlq',
        payload: { ok: true },
    });

    assert.equal(record.source_topic, 'node-ck-events');
    assert.equal(record.source_partition, 0);
    assert.equal(record.source_offset, '15');
    assert.equal(record.dlq_topic, 'node-ck-events.dlq');
    assert.equal(record.event_id, 7);
    assert.equal(record.source_node, 'CK');
    assert.equal(record.ma_sv, 'SV007');
    assert.equal(record.ma_lhp, 'CK01');
    assert.equal(record.reason, 'INVALID_EVENT');
    assert.equal(record.attempts, 1);
    assert.equal(record.payload, JSON.stringify({ ok: true }));
});
