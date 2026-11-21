// scripts/audit-drift.js
// Đối soát (CHỈ ĐỌC) bảng dang_ky_hoc_phan giữa từng Node DB và Shared DB.
// So sánh theo khóa nghiệp vụ: ma_sv + ma_lop + trang_thai.
//
// Mỗi Node có thể lưu nhiều dòng lịch sử cho cùng (ma_sv, ma_lop) do hủy rồi
// đăng ký lại; script lấy dòng mới nhất (id lớn nhất) làm trạng thái hiện tại.
//
//   node scripts/audit-drift.js
//   node scripts/audit-drift.js --node=CNTT
//   node scripts/audit-drift.js --json
//   node scripts/audit-drift.js --no-fail    # luôn exit 0
//
// Exit code: 1 nếu phát hiện lệch (trừ khi --no-fail) để dùng được trong CI/cron.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');
const {
    compareNodeWithShared,
    findSharedOrphans,
    summarize,
} = require('./lib/registrationDrift');

const ALL_NODES = ['CNTT', 'KT', 'CK'];

function parseArgs(argv) {
    const options = { nodes: ALL_NODES, json: false, failOnDrift: true };
    for (const arg of argv) {
        if (arg === '--json') options.json = true;
        else if (arg === '--no-fail') options.failOnDrift = false;
        else if (arg.startsWith('--node=')) {
            options.nodes = arg.slice('--node='.length)
                .split(',')
                .map(node => node.trim().toUpperCase())
                .filter(Boolean);
        }
    }
    return options;
}

function makePool(connectionString, applicationName) {
    return new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        application_name: applicationName,
    });
}

async function fetchNodeRows(pool) {
    const { rows } = await pool.query(`
        SELECT DISTINCT ON (dk.ma_sv, dk.ma_lop)
               dk.ma_sv, dk.ma_lop, dk.trang_thai,
               dk.hoc_ky, dk.nam_hoc, dk.thoi_gian_dang_ky, dk.thoi_gian_huy
        FROM dang_ky_hoc_phan dk
        ORDER BY dk.ma_sv, dk.ma_lop, dk.id DESC
    `);
    return rows;
}

async function fetchSharedRows(pool) {
    const { rows } = await pool.query(`
        SELECT ma_sv, ma_lhp, trang_thai, hoc_ky, nam_hoc,
               source_node, last_event_id, synced_at
        FROM dang_ky_hoc_phan
    `);
    return rows;
}

function printNodeReport(result) {
    const drift = result.statusMismatch.length + result.missingInShared.length;
    console.log(
        `\n=== Node ${result.node} ===`
        + `\n   Khớp: ${result.matched}`
        + ` | Lệch trạng thái: ${result.statusMismatch.length}`
        + ` | Thiếu ở Shared: ${result.missingInShared.length}`
    );

    if (drift === 0) {
        console.log('   ✅ Không phát hiện lệch.');
        return;
    }

    for (const row of result.statusMismatch) {
        console.log(
            `   [LỆCH TRẠNG THÁI] ma_sv=${row.ma_sv} | ma_lop=${row.ma_lop}`
            + ` | node=${row.node_trang_thai} | shared=${row.shared_trang_thai}`
            + ` | shared_source=${row.shared_source_node || '(null)'}`
            + ` | last_event_id=${row.shared_last_event_id ?? '(null)'}`
        );
    }

    for (const row of result.missingInShared) {
        console.log(
            `   [THIẾU Ở SHARED] ma_sv=${row.ma_sv} | ma_lop=${row.ma_lop}`
            + ` | node=${row.trang_thai}`
        );
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (!process.env.SHARED_DB_URL) {
        throw new Error('Thiếu SHARED_DB_URL trong .env.');
    }

    const sharedPool = makePool(process.env.SHARED_DB_URL, 'audit-drift-shared');
    const nodePools = [];

    try {
        const sharedRows = await fetchSharedRows(sharedPool);
        console.log(`🔎 Audit drift dang_ky_hoc_phan: Node DB -> Shared DB`);
        console.log(`   Shared DB: ${sharedRows.length} dòng | Nodes: ${options.nodes.join(', ')}`);

        const results = [];

        for (const node of options.nodes) {
            const connectionString = process.env[`NODE_${node}_URL`];
            if (!connectionString) {
                console.log(`\n=== Node ${node} ===\n   ⚠️  Chưa cấu hình NODE_${node}_URL, bỏ qua.`);
                continue;
            }

            const nodePool = makePool(connectionString, `audit-drift-${node}`);
            nodePools.push(nodePool);

            const nodeRows = await fetchNodeRows(nodePool);
            const result = compareNodeWithShared(node, nodeRows, sharedRows);
            results.push(result);
            if (!options.json) printNodeReport(result);
        }

        const seenKeys = new Set();
        for (const result of results) {
            for (const key of result.seenKeys) seenKeys.add(key);
        }

        // Chỉ audit 1 node: chỉ báo orphan thuộc node đó (hoặc không rõ nguồn).
        const nodeFilter = options.nodes.length === 1 ? options.nodes[0] : null;
        const orphans = findSharedOrphans(sharedRows, seenKeys, nodeFilter);
        const summary = summarize(results, orphans);
        summary.totalDrift = summary.statusMismatch + summary.missingInShared + summary.onlyInShared;

        if (!options.json && orphans.length > 0) {
            console.log(`\n=== Shared DB ===`);
            for (const row of orphans) {
                console.log(
                    `   [CHỈ CÓ Ở SHARED] ma_sv=${row.ma_sv} | ma_lop=${row.ma_lop}`
                    + ` | trang_thai=${row.trang_thai}`
                    + ` | source_node=${row.source_node || '(null)'}`
                );
            }
        }

        if (options.json) {
            const jsonResults = results.map(result => ({
                node: result.node,
                matched: result.matched,
                statusMismatch: result.statusMismatch,
                missingInShared: result.missingInShared,
            }));
            console.log(JSON.stringify({
                sharedRows: sharedRows.length,
                results: jsonResults,
                orphans,
                summary,
                timestamp: new Date().toISOString(),
            }, null, 2));
        } else {
            console.log(
                `\n📊 Tổng: khớp ${summary.matched}`
                + ` | lệch trạng thái ${summary.statusMismatch}`
                + ` | thiếu ở Shared ${summary.missingInShared}`
                + ` | chỉ có ở Shared ${summary.onlyInShared}`
                + ` | TỔNG LỆCH ${summary.totalDrift}`
            );
            console.log(summary.totalDrift === 0
                ? '✅ Shared DB khớp toàn bộ Node DB.'
                : '❌ Có drift — xem các dòng [LỆCH]/[THIẾU]/[CHỈ CÓ] ở trên.');
        }

        if (summary.totalDrift > 0 && options.failOnDrift) {
            process.exitCode = 1;
        }
    } finally {
        await Promise.all([
            sharedPool.end().catch(() => {}),
            ...nodePools.map(pool => pool.end().catch(() => {})),
        ]);
    }
}

main().catch(err => {
    console.error('❌ Audit drift thất bại:', err.message);
    process.exitCode = 1;
});
