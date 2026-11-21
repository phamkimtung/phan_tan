// scripts/replay-dlq.js
// Phát lại event trong dead_letter_event về topic nguồn để consumer xử lý lại.
// Chỉ replay event chưa replay (replayed_at IS NULL) và có event_id.
//
//   node scripts/replay-dlq.js --dry-run
//   node scripts/replay-dlq.js --limit=10
//   node scripts/replay-dlq.js --id=42
//   node scripts/replay-dlq.js --topic=node-cntt-events
//
// An toàn: consumer dedupe bằng processed_event nên event đã xử lý sẽ bị bỏ qua.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { sharedPool } = require('../sync-service/config/db');
const {
    isKafkaEnabled,
    publishEvent,
    disconnectProducer,
} = require('../sync-service/config/kafka');

function parseArgs(argv) {
    const options = { dryRun: false, limit: 50, id: null, topic: null };
    for (const arg of argv) {
        if (arg === '--dry-run') options.dryRun = true;
        else if (arg.startsWith('--limit=')) options.limit = Math.max(1, Number(arg.slice(8)) || 50);
        else if (arg.startsWith('--id=')) options.id = Number(arg.slice(5)) || null;
        else if (arg.startsWith('--topic=')) options.topic = arg.slice(8).trim() || null;
    }
    return options;
}

function stripDlqMetadata(payload) {
    const { _dlq, ...event } = payload || {};
    return event;
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (!sharedPool) throw new Error('Thiếu SHARED_DB_URL trong .env.');
    if (!isKafkaEnabled()) throw new Error('Kafka chưa cấu hình (KAFKA_BOOTSTRAP_SERVERS).');

    const filters = ['replayed_at IS NULL', 'event_id IS NOT NULL'];
    const params = [];
    if (options.id) {
        params.push(options.id);
        filters.push(`id = $${params.length}`);
    }
    if (options.topic) {
        params.push(options.topic);
        filters.push(`source_topic = $${params.length}`);
    }
    params.push(options.limit);

    const { rows } = await sharedPool.query(`
        SELECT id, source_topic, event_id, ma_sv, payload
        FROM dead_letter_event
        WHERE ${filters.join(' AND ')}
        ORDER BY id
        LIMIT $${params.length}
    `, params);

    console.log(`♻️  Replay DLQ (${options.dryRun ? 'DRY-RUN' : 'GHI THẬT'}): ${rows.length} event.`);

    let replayed = 0;
    let failed = 0;

    try {
        for (const row of rows) {
            if (options.dryRun) {
                console.log(`   [dry-run] id=${row.id} -> ${row.source_topic} (event_id=${row.event_id})`);
                continue;
            }

            try {
                await publishEvent(row.source_topic, stripDlqMetadata(row.payload), row.ma_sv);
                await sharedPool.query(
                    'UPDATE dead_letter_event SET replayed_at = CURRENT_TIMESTAMP WHERE id = $1',
                    [row.id]
                );
                replayed += 1;
                console.log(`   ✅ id=${row.id} -> ${row.source_topic}`);
            } catch (err) {
                failed += 1;
                console.error(`   ❌ id=${row.id}: ${err.message}`);
                break;
            }
        }
    } finally {
        await disconnectProducer();
        await sharedPool.end().catch(() => {});
    }

    console.log(`📊 Replay xong: ${replayed} thành công, ${failed} lỗi, ${rows.length} đã chọn.`);
    if (failed > 0) process.exitCode = 1;
}

main().catch(err => {
    console.error('❌ Replay DLQ thất bại:', err.message);
    process.exitCode = 1;
});
