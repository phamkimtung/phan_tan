// scripts/cleanup-outbox.js
// Dọn outbox_event đã publish (SENT) quá hạn lưu giữ trên cả 3 Node DB.
// Mặc định: xóa event SENT cũ hơn 7 ngày, theo batch nhỏ.
//
//   node scripts/cleanup-outbox.js                 # xóa thật
//   node scripts/cleanup-outbox.js --dry-run       # chỉ đếm
//   node scripts/cleanup-outbox.js --node=CNTT     # chỉ 1 node
//   node scripts/cleanup-outbox.js --days=14
//
// Có thể chạy định kỳ bằng cron/Task Scheduler. Outbox Publisher cũng tự dọn
// theo OUTBOX_CLEANUP_INTERVAL_MS nên script này chỉ dùng khi muốn chạy tay.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { Pool } = require('pg');
const {
    cleanupOutbox,
    DEFAULT_RETENTION_DAYS,
    DEFAULT_BATCH_SIZE,
    DEFAULT_MAX_BATCHES,
} = require('../registration-service/services/outboxCleanup');

function parseArgs(argv) {
    const options = {
        dryRun: false,
        nodes: ['CNTT', 'KT', 'CK'],
        retentionDays: DEFAULT_RETENTION_DAYS,
        batchSize: DEFAULT_BATCH_SIZE,
        maxBatches: DEFAULT_MAX_BATCHES,
    };

    for (const arg of argv) {
        if (arg === '--dry-run') options.dryRun = true;
        else if (arg.startsWith('--node=')) {
            options.nodes = arg.slice('--node='.length)
                .split(',')
                .map(node => node.trim().toUpperCase())
                .filter(Boolean);
        } else if (arg.startsWith('--days=')) {
            options.retentionDays = Math.max(1, Number(arg.slice('--days='.length)) || DEFAULT_RETENTION_DAYS);
        } else if (arg.startsWith('--batch=')) {
            options.batchSize = Math.max(1, Number(arg.slice('--batch='.length)) || DEFAULT_BATCH_SIZE);
        } else if (arg.startsWith('--max-batches=')) {
            options.maxBatches = Math.max(1, Number(arg.slice('--max-batches='.length)) || DEFAULT_MAX_BATCHES);
        }
    }

    return options;
}

async function cleanupNode(node, options) {
    const connectionString = process.env[`NODE_${node}_URL`];
    if (!connectionString) {
        console.log(`\n=== ${node}: chưa cấu hình NODE_${node}_URL, bỏ qua ===`);
        return { node, deleted: 0, matched: 0, skipped: true };
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        application_name: `cleanup-outbox-${node}`,
    });

    try {
        console.log(`\n=== Node ${node} ===`);
        const result = await cleanupOutbox(pool, {
            retentionDays: options.retentionDays,
            batchSize: options.batchSize,
            maxBatches: options.maxBatches,
            dryRun: options.dryRun,
            label: node,
        });
        console.log(options.dryRun
            ? `   Sẽ xóa: ${result.matched} event SENT cũ hơn ${options.retentionDays} ngày`
            : `   Đã xóa: ${result.deleted} event SENT cũ hơn ${options.retentionDays} ngày`);
        return { node, ...result };
    } finally {
        await pool.end().catch(() => {});
    }
}

(async () => {
    const options = parseArgs(process.argv.slice(2));
    console.log(
        `🧹 Cleanup outbox (${options.dryRun ? 'DRY-RUN' : 'GHI THẬT'}) - `
        + `giữ ${options.retentionDays} ngày - nodes: ${options.nodes.join(', ')}`
    );

    let failed = false;
    for (const node of options.nodes) {
        try {
            await cleanupNode(node, options);
        } catch (err) {
            failed = true;
            console.error(`❌ Lỗi cleanup ${node}: ${err.message}`);
        }
    }

    if (failed) process.exitCode = 1;
})();
