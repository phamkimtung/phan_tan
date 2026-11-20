// scripts/tests/drift.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
    compareNodeWithShared,
    findSharedOrphans,
    summarize,
} = require('../lib/registrationDrift');

const shared = [
    { ma_sv: 'SV1', ma_lhp: 'L1', trang_thai: 'CONFIRMED', source_node: 'CNTT' },
    { ma_sv: 'SV2', ma_lhp: 'L2', trang_thai: 'PENDING', source_node: 'CNTT' },
    { ma_sv: 'SV9', ma_lhp: 'L9', trang_thai: 'CANCELLED', source_node: 'KT' },
];

test('phát hiện lệch trạng thái theo ma_sv + ma_lop + trang_thai', () => {
    const result = compareNodeWithShared('CNTT', [
        { ma_sv: 'SV1', ma_lop: 'L1', trang_thai: 'PENDING' },
        { ma_sv: 'SV2', ma_lop: 'L2', trang_thai: 'PENDING' },
    ], shared);

    assert.equal(result.matched, 1);
    assert.equal(result.statusMismatch.length, 1);
    assert.equal(result.statusMismatch[0].ma_sv, 'SV1');
    assert.equal(result.statusMismatch[0].node_trang_thai, 'PENDING');
    assert.equal(result.statusMismatch[0].shared_trang_thai, 'CONFIRMED');
    assert.equal(result.missingInShared.length, 0);
});

test('phát hiện đăng ký chỉ có ở Node DB', () => {
    const result = compareNodeWithShared('CNTT', [
        { ma_sv: 'SV3', ma_lop: 'L3', trang_thai: 'CONFIRMED' },
    ], shared);

    assert.equal(result.missingInShared.length, 1);
    assert.equal(result.missingInShared[0].ma_sv, 'SV3');
});

test('phát hiện dòng chỉ có ở Shared DB và tôn trọng --node', () => {
    const seen = new Set();
    const result = compareNodeWithShared('CNTT', [], shared);
    for (const key of result.seenKeys) seen.add(key);

    const orphansForCntt = findSharedOrphans(shared, seen, 'CNTT');
    assert.deepEqual(
        orphansForCntt.map(row => `${row.ma_sv}/${row.ma_lop}`).sort(),
        ['SV1/L1', 'SV2/L2']
    );

    const allOrphans = findSharedOrphans(shared, seen);
    assert.equal(allOrphans.length, 3);

    const summary = summarize([result], allOrphans);
    assert.equal(summary.onlyInShared, 3);
});

test('summarize cộng dồn đúng các loại lệch', () => {
    const result = compareNodeWithShared('CNTT', [
        { ma_sv: 'SV1', ma_lop: 'L1', trang_thai: 'PENDING' },
        { ma_sv: 'SV4', ma_lop: 'L4', trang_thai: 'CONFIRMED' },
    ], shared);
    result.statusMismatch.push({});

    const summary = summarize([result], []);
    assert.equal(summary.statusMismatch, 2);
    assert.equal(summary.missingInShared, 1);
});
