// sync-service/config/kafka.js
// Kafka client cho Sync Consumer. Cùng quy ước biến môi trường với registration-service.
require('./env');
const fs = require('fs');
const path = require('path');
const { Kafka, logLevel } = require('kafkajs');

const BROKERS = (process.env.KAFKA_BOOTSTRAP_SERVERS || '')
    .split(',')
    .map(broker => broker.trim())
    .filter(Boolean);

const ENABLED = BROKERS.length > 0;
const CLIENT_ID = process.env.KAFKA_SYNC_CLIENT_ID || 'shared-db-sync-service';

const DLQ_TOPIC_SUFFIX = process.env.KAFKA_DLQ_TOPIC_SUFFIX || '.dlq';

let kafka = null;
let producer = null;
let producerPromise = null;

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

function getSyncTopics() {
    if (process.env.KAFKA_SYNC_TOPICS) {
        return process.env.KAFKA_SYNC_TOPICS
            .split(',')
            .map(topic => topic.trim())
            .filter(Boolean);
    }

    const nodes = (process.env.KAFKA_SYNC_NODES || 'CNTT,KT,CK')
        .split(',')
        .map(node => node.trim().toUpperCase())
        .filter(Boolean);

    return nodes.map(node => process.env[`KAFKA_TOPIC_${node}`]
        || `${process.env.KAFKA_TOPIC_PREFIX || 'node'}-${node.toLowerCase()}-events`);
}

// DLQ là topic "anh em" cùng partition/key với topic nguồn: <topic>.dlq
function getDlqTopic(topic) {
    return `${topic}${DLQ_TOPIC_SUFFIX}`;
}

function getDlqTopics(topics = getSyncTopics()) {
    return topics.map(getDlqTopic);
}

// Gồm cả topic nguồn và topic DLQ tương ứng.
function getAllSyncTopics() {
    const topics = getSyncTopics();
    return [...topics, ...getDlqTopics(topics)];
}

async function getProducer() {
    if (!ENABLED) return null;
    if (producer) return producer;
    if (producerPromise) return producerPromise;

    producerPromise = (async () => {
        const instance = getKafka().producer({
            allowAutoTopicCreation: String(process.env.KAFKA_ALLOW_AUTO_TOPIC_CREATION).toLowerCase() === 'true',
        });
        await instance.connect();
        producer = instance;
        console.log('[Kafka][Sync] Producer connected');
        return instance;
    })();

    try {
        return await producerPromise;
    } catch (err) {
        producerPromise = null;
        throw err;
    }
}

// Publish 1 message (dùng cho DLQ). Key giữ nguyên để cùng SV vào cùng partition.
async function publishEvent(topic, payload, key) {
    const activeProducer = await getProducer();
    if (!activeProducer) return { skipped: true };

    await activeProducer.send({
        topic,
        messages: [{
            key: key ? String(key) : null,
            value: JSON.stringify(payload),
        }],
    });
    return { skipped: false };
}

async function disconnectProducer() {
    const instance = producer;
    producer = null;
    producerPromise = null;
    if (instance) {
        await instance.disconnect().catch(() => {});
    }
}


function createConsumer() {
    if (!ENABLED) return null;
    return getKafka().consumer({
        groupId: process.env.KAFKA_CONSUMER_GROUP || 'shared-db-registration-sync',
        sessionTimeout: Number(process.env.KAFKA_SESSION_TIMEOUT_MS || 30000),
        heartbeatInterval: Number(process.env.KAFKA_HEARTBEAT_INTERVAL_MS || 3000),
    });
}

function createAdmin() {
    if (!ENABLED) return null;
    return getKafka().admin();
}

module.exports = {
    ENABLED,
    DLQ_TOPIC_SUFFIX,
    isKafkaEnabled: () => ENABLED,
    getKafka,
    createConsumer,
    createAdmin,
    getProducer,
    publishEvent,
    disconnectProducer,
    getSyncTopics,
    getDlqTopic,
    getDlqTopics,
    getAllSyncTopics,
};
