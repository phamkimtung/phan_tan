// sync-service/create-topics.js
// Tạo các topic node-*-events và topic DLQ tương ứng (<topic>.dlq).
const { createAdmin, getAllSyncTopics, isKafkaEnabled } = require('./config/kafka');

async function main() {
    if (!isKafkaEnabled()) {
        throw new Error('Kafka chưa cấu hình (KAFKA_BOOTSTRAP_SERVERS).');
    }

    const admin = createAdmin();
    await admin.connect();

    const topics = getAllSyncTopics();
    const numPartitions = Number(process.env.KAFKA_TOPIC_PARTITIONS || 3);
    const replicationFactor = Number(process.env.KAFKA_TOPIC_REPLICATION_FACTOR || 1);

    const created = await admin.createTopics({
        waitForLeaders: true,
        topics: topics.map(topic => ({
            topic,
            numPartitions,
            replicationFactor,
        })),
    });

    console.log(created
        ? `[Kafka] Đã tạo topics: ${topics.join(', ')}`
        : '[Kafka] Topics đã tồn tại, không tạo mới.');

    await admin.disconnect();
}

main().catch(async err => {
    console.error('[Kafka] Tạo topic thất bại:', err.message);
    process.exitCode = 1;
});
