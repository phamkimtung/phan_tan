// sync-service/server.js
// Shared DB Sync Service: Kafka consumer + health endpoint.
require('./config/env');
const express = require('express');
const { sharedPool } = require('./config/db');
const { isKafkaEnabled } = require('./config/kafka');
const { startSyncConsumer, stopSyncConsumer, getSyncStats } = require('./services/syncConsumer');

const app = express();
app.use(express.json());

app.get('/health', async (req, res) => {
    let sharedDb = 'not configured';
    if (sharedPool) {
        try {
            await sharedPool.query('SELECT 1');
            sharedDb = 'ok';
        } catch (err) {
            sharedDb = `fail: ${err.message}`;
        }
    }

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
});

app.get('/', (req, res) => {
    res.json({
        service: 'Shared DB Sync Service',
        description: 'Đồng bộ bất đồng bộ Node Khoa -> Kafka -> Shared DB',
        endpoints: ['GET /health'],
    });
});

const PORT = process.env.SYNC_SERVICE_PORT || 3005;
const server = app.listen(PORT, async () => {
    console.log(`🔁 Shared DB Sync Service: http://localhost:${PORT}`);
    try {
        await startSyncConsumer();
    } catch (err) {
        console.error('[Sync] Không thể khởi động consumer:', err.message);
    }
});

async function shutdown(signal) {
    console.log(`\n[${signal}] Đang dừng Sync Service...`);
    server.close();
    await stopSyncConsumer();
    if (sharedPool) await sharedPool.end().catch(() => {});
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
