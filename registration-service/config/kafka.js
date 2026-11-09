// registration-service/config/kafka.js
// Kafka client dùng chung cho các Node Khoa.
// - Không cấu hình KAFKA_BOOTSTRAP_SERVERS => tắt Kafka (no-op, không crash).
// - Hỗ trợ Aiven/self-hosted: SSL, SASL PLAIN / SCRAM-SHA-256 / SCRAM-SHA-512.
const fs = require('fs');
const path = require('path');

// Cho phép dùng chung node_modules đã cài ở auth-service/root (nếu có).
for (const candidate of [
    path.join(__dirname, '../node_modules'),
    path.join(__dirname, '../../auth-service/node_modules'),
    path.join(__dirname, '../../node_modules'),
]) {
    if (fs.existsSync(candidate)) module.paths.push(candidate);
}

const { Kafka, logLevel } = require('kafkajs');

const BROKERS = (process.env.KAFKA_BOOTSTRAP_SERVERS || '')
    .split(',')
    .map(broker => broker.trim())
    .filter(Boolean);

const ENABLED = BROKERS.length > 0;
const CLIENT_ID = process.env.KAFKA_CLIENT_ID || `registration-node-${process.env.NODE_NAME || 'CNTT'}`;

let kafka = null;
let producer = null;
let producerReady = false;

function resolveCaCertificate() {
    if (process.env.KAFKA_CA_CERT) {
        return process.env.KAFKA_CA_CERT.replace(/\\n/g, '\n');
    }

    const candidates = [
        process.env.KAFKA_CA_CERT_PATH,
        path.join(process.cwd(), 'certs', 'ca.pem'),
        path.join(process.cwd(), 'ca.pem'),
        path.join(__dirname, '../../certs/ca.pem'),
        path.join(__dirname, '../certs/ca.pem'),
    ].filter(Boolean);

    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
            return fs.readFileSync(candidate, 'utf8');
        }
    }
    return null;
}

function buildSslConfig() {
    if (String(process.env.KAFKA_SSL).toLowerCase() === 'false') return false;

    const ca = resolveCaCertificate();
    if (ca) {
        return {
            ca: [ca],
            rejectUnauthorized: String(process.env.KAFKA_REJECT_UNAUTHORIZED).toLowerCase() !== 'false',
        };
    }

    // Không có CA: vẫn bật SSL nhưng bỏ kiểm tra chứng chỉ (giống cấu hình cũ).
    // Khuyến nghị đặt KAFKA_CA_CERT_PATH trỏ tới ca.pem của Aiven.
    return { rejectUnauthorized: false };
}

function buildSaslConfig() {
    const mechanism = String(process.env.KAFKA_SASL_MECHANISM || 'plain').toLowerCase();
    if (mechanism === 'none' || !process.env.KAFKA_USER || !process.env.KAFKA_PASSWORD) {
        return undefined;
    }

    const supported = ['plain', 'scram-sha-256', 'scram-sha-512'];
    if (!supported.includes(mechanism)) {
        throw new Error(`KAFKA_SASL_MECHANISM không hợp lệ: ${mechanism}. Dùng một trong ${supported.join(', ')}.`);
    }

    return {
        mechanism,
        username: process.env.KAFKA_USER,
        password: process.env.KAFKA_PASSWORD,
    };
}

function getKafka() {
    if (!ENABLED) return null;
    if (kafka) return kafka;

    kafka = new Kafka({
        clientId: CLIENT_ID,
        brokers: BROKERS,
        ssl: buildSslConfig(),
        sasl: buildSaslConfig(),
        logLevel: process.env.KAFKA_LOG_LEVEL
            ? logLevel[String(process.env.KAFKA_LOG_LEVEL).toUpperCase()]
            : logLevel.NOTHING,
        retry: {
            initialRetryTime: Number(process.env.KAFKA_RETRY_INITIAL_MS || 300),
            retries: Number(process.env.KAFKA_RETRY_COUNT || 8),
        },
    });
    return kafka;
}

async function getProducer() {
    if (!ENABLED) return null;
    if (producerReady) return producer;

    producer = getKafka().producer({
        allowAutoTopicCreation: String(process.env.KAFKA_ALLOW_AUTO_TOPIC_CREATION).toLowerCase() === 'true',
    });
    await producer.connect();
    producerReady = true;
    console.log('[Kafka] Producer connected');
    return producer;
}

// Tên topic của node hiện tại. Có thể override bằng KAFKA_TOPIC_CNTT/KAFKA_TOPIC_KT/...
function topicForNode(nodeName = process.env.NODE_NAME || 'CNTT') {
    const normalized = String(nodeName).toUpperCase();
    return process.env[`KAFKA_TOPIC_${normalized}`]
        || `${process.env.KAFKA_TOPIC_PREFIX || 'node'}-${normalized.toLowerCase()}-events`;
}

// Publish 1 event đã được Outbox Publisher chuẩn bị.
async function publishEvent(topic, payload, key) {
    if (!ENABLED) {
        return { skipped: true };
    }

    const activeProducer = await getProducer();
    await activeProducer.send({
        topic,
        messages: [{
            key: key || payload?.ma_sv || null,
            value: JSON.stringify(payload),
        }],
    });
    return { skipped: false };
}

// Giữ tương thích với code cũ (fire-and-forget). Không dùng trong luồng mới.
async function sendKafkaEvent(topic, payload) {
    if (!ENABLED) {
        console.log(`[Kafka][SKIP] ${topic}: ${payload?.event_type}`);
        return;
    }
    try {
        await publishEvent(topic, payload, payload?.ma_sv);
        console.log(`[Kafka] Sent to ${topic}: ${payload?.event_type}`);
    } catch (err) {
        console.error(`[Kafka] Send error to ${topic}:`, err.message);
    }
}

async function disconnectProducer() {
    if (producer && producerReady) {
        await producer.disconnect().catch(() => {});
        producerReady = false;
    }
}

module.exports = {
    ENABLED,
    isKafkaEnabled: () => ENABLED,
    getKafka,
    getProducer,
    publishEvent,
    topicForNode,
    sendKafkaEvent,
    disconnectProducer,
};
