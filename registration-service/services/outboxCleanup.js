// registration-service/services/outboxCleanup.js
// Dọn outbox_event đã publish xong để bảng không phình mãi.
//
// Chỉ xóa event đã ở trạng thái SENT và đã gửi quá OUTBOX_RETENTION_DAYS
// (mặc định 7 ngày). Event PENDING/FAILED không bao giờ bị xóa.
// Xóa theo batch nhỏ để tránh khóa bảng lâu trên Neon.

const { pool: defaultPool, NODE_NAME } = require('../config/db');

const DEFAULT_RETENTION_DAYS = Math.max(1, Number(process.env.OUTBOX_RETENTION_DAYS || 7));
const DEFAULT_BATCH_SIZE = Math.max(1, Number(process.env.OUTBOX_CLEANUP_BATCH_SIZE || 1000));
const DEFAULT_MAX_BATCHES = Math.max(1, Number(process.env.OUTBOX_CLEANUP_MAX_BATCHES || 20));

function normalizeOptions(options = {}) {
    return {
        retentionDays: Math.max(1, Number(options.retentionDays || DEFAULT_RETENTION_DAYS)),
        batchSize: Math.max(1, Number(options.batchSize || DEFAULT_BATCH_SIZE)),
        maxBatches: Math.max(1, Number(options.maxBatches || DEFAULT_MAX_BATCHES)),
        dryRun: Boolean(options.dryRun),
        label: options.label || NODE_NAME,
    };
}

const DELETE_SQL = `
    DELETE FROM outbox_event
    WHERE id IN (
        SELECT id
        FROM outbox_event
        WHERE trang_thai = 'SENT'
          AND sent_at IS NOT NULL
          AND sent_at < CURRENT_TIMESTAMP - ($1::int * INTERVAL '1 day')
        ORDER BY id
        LIMIT $2
    )
`;

const COUNT_SQL = `
    SELECT COUNT(*)::int AS total
    FROM outbox_event
    WHERE trang_thai = 'SENT'
      AND sent_at IS NOT NULL
      AND sent_at < CURRENT_TIMESTAMP - ($1::int * INTERVAL '1 day')
`;

async function cleanupOutbox(targetPool = defaultPool, options = {}) {
    if (!targetPool) {
        return { deleted: 0, matched: 0, batches: 0, skipped: 'no-db' };
    }

    const { retentionDays, batchSize, maxBatches, dryRun, label } = normalizeOptions(options);

    if (dryRun) {
        const { rows } = await targetPool.query(COUNT_SQL, [retentionDays]);
        const matched = Number(rows[0]?.total || 0);
        console.log(
            `[OutboxCleanup] ${label}: dry-run, ${matched} event SENT cũ hơn ${retentionDays} ngày.`
        );
        return { deleted: 0, matched, batches: 0, dryRun: true };
    }

    let deleted = 0;
    let batches = 0;

    for (let i = 0; i < maxBatches; i += 1) {
        const result = await targetPool.query(DELETE_SQL, [retentionDays, batchSize]);
        batches += 1;
        deleted += result.rowCount;

        if (result.rowCount < batchSize) break;
    }

    if (deleted > 0) {
        console.log(
            `[OutboxCleanup] ${label}: đã xóa ${deleted} event SENT cũ hơn ${retentionDays} ngày `
            + `(${batches} batch).`
        );
    }

    return { deleted, matched: deleted, batches, dryRun: false };
}

module.exports = {
    cleanupOutbox,
    DEFAULT_RETENTION_DAYS,
    DEFAULT_BATCH_SIZE,
    DEFAULT_MAX_BATCHES,
};
