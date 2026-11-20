// scripts/tests/backfill.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildUpsertBatch } = require('../backfill-shared');

function nodeRow(overrides = {}) {
    return {
        ma_sv: 'SV001',
        ma_lop: 'L-CNTT101-01',
        ma_mon: 'CNTT101',
        ma_khoa: 'CNTT',
        hoc_ky: 'HK1',
        nam_hoc: '2026-2027',
        thoi_gian_dang_ky: new Date('2026-11-01T00:00:00Z'),
        trang_thai: 'CONFIRMED',
        thoi_gian_huy: null,
        last_event_id: 12,
        ...overrides,
    };
}

test('mỗi VALUES tuple có đủ 12 biểu thức cho 12 cột', () => {
    const statement = buildUpsertBatch([nodeRow(), nodeRow({ ma_sv: 'SV002' })], 'CNTT');

    const columnBlock = statement.text.match(
        /INSERT INTO dang_ky_hoc_phan\s*\(([\s\S]*?)\)\s*VALUES/
    );
    assert.ok(columnBlock, 'phải tìm thấy danh sách cột');
    const columns = columnBlock[1]
        .split(',')
        .map(column => column.trim())
        .filter(Boolean);
    assert.equal(columns.length, 12);

    // 11 tham số / dòng + CURRENT_TIMESTAMP cho synced_at.
    assert.equal(statement.params.length, 22);
    assert.equal((statement.text.match(/\$\d+/g) || []).length, 22);
    assert.equal((statement.text.match(/CURRENT_TIMESTAMP\)/g) || []).length, 2);
});

test('guard last_event_id có mặt mặc định và biến mất khi --force', () => {
    const guarded = buildUpsertBatch([nodeRow()], 'CNTT', false);
    assert.match(guarded.text, /WHERE COALESCE\(EXCLUDED\.last_event_id, 0\)/);

    const forced = buildUpsertBatch([nodeRow()], 'CNTT', true);
    assert.doesNotMatch(forced.text, /WHERE COALESCE\(EXCLUDED\.last_event_id, 0\)/);
});
