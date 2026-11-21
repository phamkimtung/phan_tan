// scripts/backfill-shared.js
// Backfill read-model Shared DB từ toàn bộ Node DB (idempotent).
//
// Với mỗi Node:
//   1) đọc trạng thái hiện tại của dang_ky_hoc_phan (1 dòng mới nhất / cặp
//      ma_sv + ma_lop, kèm metadata lớp);
//   2) upsert sang Shared DB theo khóa (ma_sv, ma_lhp).
//
// last_event_id của từng dòng được lấy từ outbox_event lớn nhất cùng ma_gd,
// nhờ đó:
//   - backfill chạy lại nhiều lần vẫn cho cùng kết quả;
//   - event cũ đến muộn (đã phản ánh trong Node DB) không đè dữ liệu backfill;
//   - event mới hơn vẫn được consumer áp dụng bình thường.
//
//   node scripts/backfill-shared.js
//   node scripts/backfill-shared.js --dry-run
//   node scripts/backfill-shared.js --node=CNTT,KT
//   node scripts/backfill-shared.js --batch=500
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');

const ALL_NODES = ['CNTT', 'KT', 'CK'];
const DEFAULT_BATCH_SIZE = 500;

function parseArgs(argv) {
    const options = { nodes: ALL_NODES, dryRun: false, force: false, batchSize: DEFAULT_BATCH_SIZE };
    for (const arg of argv) {
        if (arg === '--dry-run') options.dryRun = true;
        else if (arg === '--force') options.force = true;
        else if (arg.startsWith('--node=')) {
            options.nodes = arg.slice('--node='.length)
                .split(',')
                .map(node => node.trim().toUpperCase())
                .filter(Boolean);
        } else if (arg.startsWith('--batch=')) {
            options.batchSize = Math.max(1, Number(arg.slice('--batch='.length)) || DEFAULT_BATCH_SIZE);
        }
    }
    return options;
}

function makePool(connectionString, applicationName) {
    return new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 2,
        application_name: applicationName,
    });
}

async function fetchNodeRows(pool) {
    const { rows } = await pool.query(`
        SELECT DISTINCT ON (dk.ma_sv, dk.ma_lop)
               dk.ma_sv,
               dk.ma_lop,
               dk.trang_thai,
               dk.hoc_ky,
               dk.nam_hoc,
               dk.thoi_gian_dang_ky,
               dk.thoi_gian_huy,
               l.ma_mon,
               l.ma_khoa,
               COALESCE(MAX(o.id), 0) AS last_event_id
        FROM dang_ky_hoc_phan dk
        LEFT JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
        LEFT JOIN outbox_event o ON o.aggregate_id = dk.ma_gd::text
        GROUP BY dk.id, dk.ma_sv, dk.ma_lop, dk.trang_thai, dk.hoc_ky, dk.nam_hoc,
                 dk.thoi_gian_dang_ky, dk.thoi_gian_huy, l.ma_mon, l.ma_khoa
        ORDER BY dk.ma_sv, dk.ma_lop, dk.id DESC
    `);
    return rows;
}

function buildUpsertBatch(rows, node, force = false) {
    const params = [];
    const tuples = rows.map(row => {
        const values = [
            row.ma_sv,
            row.ma_lop,
            row.ma_mon || null,
            row.ma_khoa || node,
            row.hoc_ky || null,
            row.nam_hoc || null,
            row.thoi_gian_dang_ky,
            row.trang_thai,
            row.thoi_gian_huy || null,
            node,
            Number(row.last_event_id) || 0,
        ];
        const placeholders = values.map(value => `$${params.push(value)}`);
        // Cột thứ 12 là synced_at, dùng biểu thức cố định.
        placeholders.push('CURRENT_TIMESTAMP');
        return `(${placeholders.join(', ')})`;
    });

    // Mặc định chỉ ghi khi Node không cũ hơn event Shared đã có. Nếu một event
    // mới vừa được consumer áp dụng trong lúc backfill đang chạy, câu UPDATE
    // sẽ không đè trạng thái mới hơn đó. Dùng --force để bỏ qua bảo vệ này.
    const guard = force
        ? ''
        : `
            WHERE COALESCE(EXCLUDED.last_event_id, 0)
                  >= COALESCE(dang_ky_hoc_phan.last_event_id, 0)
        `;

    return {
        text: `
            INSERT INTO dang_ky_hoc_phan
                (ma_sv, ma_lhp, ma_mon, ma_khoa, hoc_ky, nam_hoc,
                 ngay_dang_ky, trang_thai, thoi_gian_huy,
                 source_node, last_event_id, synced_at)
            VALUES ${tuples.join(',')}
            ON CONFLICT (ma_sv, ma_lhp) DO UPDATE
            SET ma_mon        = COALESCE(EXCLUDED.ma_mon, dang_ky_hoc_phan.ma_mon),
                ma_khoa       = COALESCE(EXCLUDED.ma_khoa, dang_ky_hoc_phan.ma_khoa),
                hoc_ky        = COALESCE(EXCLUDED.hoc_ky, dang_ky_hoc_phan.hoc_ky),
                nam_hoc       = COALESCE(EXCLUDED.nam_hoc, dang_ky_hoc_phan.nam_hoc),
                ngay_dang_ky  = EXCLUDED.ngay_dang_ky,
                trang_thai    = EXCLUDED.trang_thai,
                thoi_gian_huy = EXCLUDED.thoi_gian_huy,
                source_node   = COALESCE(EXCLUDED.source_node, dang_ky_hoc_phan.source_node),
                last_event_id = GREATEST(
                                    COALESCE(dang_ky_hoc_phan.last_event_id, 0),
                                    COALESCE(EXCLUDED.last_event_id, 0)
                                ),
                synced_at     = CURRENT_TIMESTAMP
            ${guard}
        `,
        params,
    };
}

async function upsertRows(sharedPool, rows, node, options) {
    let applied = 0;

    for (let start = 0; start < rows.length; start += options.batchSize) {
        const batch = rows.slice(start, start + options.batchSize);
        const statement = buildUpsertBatch(batch, node, options.force);
        const client = await sharedPool.connect();

        try {
            await client.query('BEGIN');
            const result = await client.query(statement.text, statement.params);
            applied += result.rowCount;

            if (options.dryRun) {
                await client.query('ROLLBACK');
            } else {
                await client.query('COMMIT');
            }
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }

        console.log(
            `   ${options.dryRun ? '[dry-run]' : 'Đã upsert'} `
            + `${Math.min(start + batch.length, rows.length)}/${rows.length} dòng...`
        );
    }

    return applied;
}

async function backfillNode(sharedPool, node, options) {
    const connectionString = process.env[`NODE_${node}_URL`];
    if (!connectionString) {
        console.log(`\n=== ${node}: chưa cấu hình NODE_${node}_URL, bỏ qua ===`);
        return { node, read: 0, applied: 0, skipped: 0, unconfigured: true };
    }

    const nodePool = makePool(connectionString, `backfill-${node}`);
    try {
        console.log(`\n=== Node ${node} ===`);
        const rows = await fetchNodeRows(nodePool);
        console.log(`   Đọc được ${rows.length} đăng ký hiện tại.`);

        const applied = await upsertRows(sharedPool, rows, node, options);
        const skipped = rows.length - applied;
        console.log(
            options.dryRun
                ? `   [dry-run] Sẽ ghi ${applied} dòng vào Shared DB (đã rollback).`
                : `   ✅ Đã upsert ${applied} dòng vào Shared DB.`
        );
        if (skipped > 0) {
            console.log(`   ℹ️  Bỏ qua ${skipped} dòng vì Shared đã có event mới hơn (dùng --force nếu cần).`);
        }

        return { node, read: rows.length, applied, skipped, skippedRows: skipped };
    } finally {
        await nodePool.end().catch(() => {});
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (!process.env.SHARED_DB_URL) {
        throw new Error('Thiếu SHARED_DB_URL trong .env.');
    }

    console.log(
        `📥 Backfill Shared DB (${options.dryRun ? 'DRY-RUN' : 'GHI THẬT'}) `
        + `- nodes: ${options.nodes.join(', ')} - batch: ${options.batchSize}`
        + `${options.force ? ' - FORCE (bỏ qua guard last_event_id)' : ''}`
    );

    const sharedPool = makePool(process.env.SHARED_DB_URL, 'backfill-shared');
    const results = [];
    let failed = false;

    try {
        for (const node of options.nodes) {
            try {
                results.push(await backfillNode(sharedPool, node, options));
            } catch (err) {
                failed = true;
                console.error(`❌ Backfill ${node} thất bại: ${err.message}`);
            }
        }
    } finally {
        await sharedPool.end().catch(() => {});
    }

    const totalRead = results.reduce((sum, item) => sum + item.read, 0);
    const totalApplied = results.reduce((sum, item) => sum + item.applied, 0);
    const totalSkipped = results.reduce((sum, item) => sum + (item.skipped || 0), 0);
    console.log(
        `\n📊 Tổng: đọc ${totalRead} dòng, ${options.dryRun ? 'sẽ ghi' : 'đã ghi'} ${totalApplied} dòng`
        + (totalSkipped > 0 ? `, bỏ qua ${totalSkipped} dòng.` : '.')
    );

    if (failed) process.exitCode = 1;
}

if (require.main === module) {
    main().catch(err => {
        console.error('❌ Backfill thất bại:', err.message);
        process.exitCode = 1;
    });
}

module.exports = {
    buildUpsertBatch,
};
