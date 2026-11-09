// sync-service/tests/registrationProjection.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
    normalizeEvent,
    EVENT_STATUS,
} = require('../services/registrationProjection');

test('map event COURSE_HELD -> PENDING', () => {
    const event = normalizeEvent({
        event_id: 10,
        event_type: 'COURSE_HELD',
        source_node: 'CNTT',
        ma_sv: 'sv001',
        ma_lop: 'CNTT01',
        ma_mon: 'INT101',
        ma_khoa: 'CNTT',
        hoc_ky: 'HK1',
        nam_hoc: '2026',
    });

    assert.equal(event.trang_thai, 'PENDING');
    assert.equal(event.ma_lhp, 'CNTT01');
    assert.equal(event.last_event_id, 10);
});

test('map event COURSE_REGISTERED -> CONFIRMED', () => {
    assert.equal(EVENT_STATUS.COURSE_REGISTERED, 'CONFIRMED');
    assert.equal(EVENT_STATUS.REG_CONFIRMED, 'CONFIRMED');
});

test('map event COURSE_CANCELLED -> CANCELLED và giữ thời gian hủy', () => {
    const event = normalizeEvent({
        event_id: 11,
        event_type: 'COURSE_CANCELLED',
        node: 'KT',
        ma_sv: 'sv002',
        ma_lop: 'KT01',
        thoi_gian_huy: '2026-11-08T10:00:00.000Z',
    });

    assert.equal(event.trang_thai, 'CANCELLED');
    assert.equal(event.source_node, 'KT');
    assert.equal(event.thoi_gian_huy.toISOString(), '2026-11-08T10:00:00.000Z');
});

test('hỗ trợ payload lồng nhau từ message cũ', () => {
    const event = normalizeEvent({
        event_id: 12,
        event_type: 'COURSE_HELD',
        node: 'CK',
        payload: {
            ma_sv: 'sv003',
            ma_lop: 'CK01',
            ma_mon: 'CK101',
        },
    });

    assert.equal(event.ma_sv, 'sv003');
    assert.equal(event.ma_mon, 'CK101');
});

test('báo lỗi khi thiếu ma_sv', () => {
    assert.throws(
        () => normalizeEvent({ event_type: 'COURSE_HELD', ma_lop: 'X' }),
        /ma_sv/
    );
});

test('báo lỗi khi trạng thái không hợp lệ', () => {
    assert.throws(
        () => normalizeEvent({ event_type: 'UNKNOWN', ma_sv: 'sv001', ma_lop: 'X' }),
        /trạng thái/
    );
});
