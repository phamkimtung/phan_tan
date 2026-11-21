// sync-service/server.js
// Shared DB Sync Service: Kafka consumer + health endpoint.
require('./config/env');
const express = require('express');
const { sharedPool } = require('./config/db');
const { isKafkaEnabled } = require('./config/kafka');
const { startSyncConsumer, stopSyncConsumer, getSyncStats } = require('./services/syncConsumer');
const {
    installProcessGuards,
    installHttpSafety,
    createErrorHandler,
    probeWithTimeout,
    asyncHandler,
} = require('../shared/runtime');

const app = express();
app.use(express.json());

// Liveness: không phụ thuộc DB/Kafka.
app.get('/health/live', (req, res) => {
    res.json({ ok: true, service: 'sync-service', uptime: process.uptime() });
});

app.get('/health', asyncHandler(async (req, res) => {
    const probeMs = Math.max(300, Number(process.env.HEALTH_PROBE_TIMEOUT_MS || 1500));
    const sharedDb = sharedPool
        ? await probeWithTimeout(() => sharedPool.query('SELECT 1'), probeMs)
        : 'not configured';

    const consumer = getSyncStats();
    const healthy = sharedDb === 'ok' && (!isKafkaEnabled() || consumer.running);
    res.status(healthy ? 200 : 503).json({
        service: 'Shared DB Sync Service',
        status: healthy ? 'UP' : 'DEGRADED',
        sharedDb,
        kafkaEnabled: isKafkaEnabled(),
        consumer,
        timestamp: new Date().toISOString(),
    });
}));

app.get('/dlq/stats', asyncHandler(async (req, res) => {
    if (!sharedPool) {
        res.status(503).json({ error: 'SHARED_DB_URL chưa cấu hình.' });
        return;
    }

    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 20)));
    const [total, byTopic, recent] = await Promise.all([
        sharedPool.query('SELECT COUNT(*)::int AS total FROM dead_letter_event'),
        sharedPool.query(`
            SELECT source_topic, dlq_topic, reason, so_event, cu_nhat, moi_nhat
            FROM dlq_stats
            ORDER BY so_event DESC, source_topic
        `),
        sharedPool.query(`
            SELECT id, source_topic, source_partition, source_offset, dlq_topic,
                   event_id, source_node, ma_sv, ma_lhp, event_type,
                   reason, error_message, attempts, failed_at, replayed_at
            FROM dead_letter_event
            ORDER BY id DESC
            LIMIT $1
        `, [limit]),
    ]);

    res.json({
        total: total.rows[0]?.total || 0,
        byTopic: byTopic.rows,
        recent: recent.rows,
        consumer: getSyncStats(),
        timestamp: new Date().toISOString(),
    });
}));

app.get('/', (req, res) => {
    res.json({
        service: 'Shared DB Sync Service',
        description: 'Đồng bộ bất đồng bộ Node Khoa -> Kafka -> Shared DB (kèm DLQ)',
        endpoints: ['GET /health', 'GET /dlq/stats'],
    });
});

app.use(createErrorHandler({ service: 'sync-service' }));

const PORT = process.env.SYNC_SERVICE_PORT || 3005;
const server = app.listen(PORT, async () => {
    console.log(`🔁 Shared DB Sync Service: http://localhost:${PORT}`);
    try {
        await startSyncConsumer();
    } catch (err) {
        console.error('[Sync] Không thể khởi động consumer:', err.message);
    }
});

installHttpSafety(server);
installProcessGuards({
    service: 'sync-service',
    server,
    onShutdown: async () => {
        await stopSyncConsumer();
        if (sharedPool) await sharedPool.end().catch(() => {});
    },
});

module.exports = app;
