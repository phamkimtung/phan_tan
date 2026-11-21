// scripts/lib/registrationDrift.js
// Logic thuần (không kết nối DB) để đối soát dang_ky_hoc_phan giữa Node DB
// và Shared DB. Tách riêng để unit-test được.

function pairKey(maSv, maLop) {
    return `${maSv}\u0001${maLop}`;
}

function normalizeNodeRow(row) {
    return {
        ma_sv: row.ma_sv,
        ma_lop: row.ma_lop,
        trang_thai: row.trang_thai,
        hoc_ky: row.hoc_ky ?? null,
        nam_hoc: row.nam_hoc ?? null,
        thoi_gian_dang_ky: row.thoi_gian_dang_ky ?? null,
        thoi_gian_huy: row.thoi_gian_huy ?? null,
    };
}

function normalizeSharedRow(row) {
    return {
        ma_sv: row.ma_sv,
        ma_lop: row.ma_lhp,
        trang_thai: row.trang_thai,
        hoc_ky: row.hoc_ky ?? null,
        nam_hoc: row.nam_hoc ?? null,
        source_node: row.source_node ?? null,
        last_event_id: row.last_event_id ?? null,
        synced_at: row.synced_at ?? null,
    };
}

// So sánh 1 node với toàn bộ Shared DB.
// nodeRows phải là "trạng thái hiện tại" của node: 1 dòng / (ma_sv, ma_lop).
function compareNodeWithShared(nodeName, nodeRows, sharedRows) {
    const sharedByKey = new Map();
    for (const row of sharedRows) {
        sharedByKey.set(pairKey(row.ma_sv, row.ma_lhp), row);
    }

    const result = {
        node: nodeName,
        matched: 0,
        statusMismatch: [],
        missingInShared: [],
        seenKeys: new Set(),
    };

    for (const raw of nodeRows) {
        const nodeRow = normalizeNodeRow(raw);
        const key = pairKey(nodeRow.ma_sv, nodeRow.ma_lop);
        result.seenKeys.add(key);

        const sharedRow = sharedByKey.get(key);
        if (!sharedRow) {
            result.missingInShared.push(nodeRow);
            continue;
        }

        if (String(sharedRow.trang_thai) !== String(nodeRow.trang_thai)) {
            result.statusMismatch.push({
                ma_sv: nodeRow.ma_sv,
                ma_lop: nodeRow.ma_lop,
                node_trang_thai: nodeRow.trang_thai,
                shared_trang_thai: sharedRow.trang_thai,
                node_hoc_ky: nodeRow.hoc_ky,
                shared_hoc_ky: sharedRow.hoc_ky,
                shared_source_node: sharedRow.source_node,
                shared_last_event_id: sharedRow.last_event_id,
            });
            continue;
        }

        result.matched += 1;
    }

    return result;
}

// Dòng Shared DB không tìm thấy ở bất kỳ Node DB nào.
// nodeFilter: nếu chỉ audit 1 node, bỏ qua dòng Shared thuộc node khác.
function findSharedOrphans(sharedRows, seenKeys, nodeFilter = null) {
    const filter = nodeFilter ? String(nodeFilter).toUpperCase() : null;
    const orphans = [];

    for (const raw of sharedRows) {
        if (seenKeys.has(pairKey(raw.ma_sv, raw.ma_lhp))) continue;

        const row = normalizeSharedRow(raw);
        if (filter) {
            const source = row.source_node ? String(row.source_node).toUpperCase() : null;
            if (source && source !== filter) continue;
        }
        orphans.push(row);
    }

    return orphans;
}

function summarize(results, orphans) {
    return results.reduce((acc, result) => {
        acc.matched += result.matched;
        acc.statusMismatch += result.statusMismatch.length;
        acc.missingInShared += result.missingInShared.length;
        return acc;
    }, {
        matched: 0,
        statusMismatch: 0,
        missingInShared: 0,
        onlyInShared: orphans.length,
        totalDrift: 0,
    });
}

module.exports = {
    pairKey,
    compareNodeWithShared,
    findSharedOrphans,
    summarize,
};
