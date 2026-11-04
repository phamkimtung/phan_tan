// registration-service/config/kafka.js
// Nếu chưa cấu hình Kafka -> no-op (không crash hệ thống)
const { Kafka } = require('kafkajs');

const ENABLED = !!(process.env.KAFKA_BOOTSTRAP_SERVERS && process.env.KAFKA_USER && process.env.KAFKA_PASSWORD);

let producer = null;
let producerReady = false;

if (ENABLED) {
    const kafka = new Kafka({
        clientId: `registration-node-${process.env.NODE_NAME || 'CNTT'}`,
        brokers: [process.env.KAFKA_BOOTSTRAP_SERVERS],
        ssl: true,
        sasl: {
            mechanism: 'plain',
            username: process.env.KAFKA_USER,
            password: process.env.KAFKA_PASSWORD,
        },
    });
    producer = kafka.producer();
}

async function ensureProducer() {
    if (!producer || producerReady) return;
    await producer.connect();
    producerReady = true;
    console.log('[Kafka] Producer connected');
}

async function sendKafkaEvent(topic, payload) {
    if (!ENABLED) {
        console.log(`[Kafka][SKIP] ${topic}: ${payload?.event_type}`);
        return;
    }
    try {
        await ensureProducer();
        await producer.send({
            topic,
            messages: [{ value: JSON.stringify(payload) }],
        });
        console.log(`[Kafka] Sent to ${topic}: ${payload?.event_type}`);
    } catch (err) {
        console.error(`[Kafka] Send error to ${topic}:`, err.message);
    }
}

module.exports = { sendKafkaEvent };