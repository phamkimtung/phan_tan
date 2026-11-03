// registration-service/config/kafka.js
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

/**
 * Gửi sự kiện Kafka
 * @param {string} topic Tên topic (VD: node-cntt-events)
 * @param {object} eventData Dữ liệu sự kiện
 */
async function sendKafkaEvent(topic, eventData) {
    const payload = {
        topic,
        event: eventData,
        timestamp: new Date().toISOString(),
    };

    console.log(`[Kafka Event Emitted] [${topic}]:`, JSON.stringify(payload, null, 2));

    // Kiểm tra xem script kafka_client.py và cert có sẵn không
    const pyScript = fs.existsSync(path.join(__dirname, '../../shared/scripts/kafka_client.py'))
        ? path.join(__dirname, '../../shared/scripts/kafka_client.py')
        : path.join(__dirname, '../../kafka_client.py');

    const caPem = fs.existsSync(path.join(__dirname, '../../shared/certs/ca.pem'))
        ? path.join(__dirname, '../../shared/certs/ca.pem')
        : path.join(__dirname, '../../ca.pem');

    if (fs.existsSync(pyScript) && fs.existsSync(caPem)) {
        try {
            // Chạy Python script nền để gửi sự kiện mà không block request chính
            const pyProcess = spawn('python', [
                '-c',
                `
import sys, json
from kafka_client import send_event
data = json.loads(sys.argv[1])
topic = sys.argv[2]
try:
    send_event(topic, data)
    print("SUCCESS")
except Exception as e:
    print(f"ERROR: {e}")
`,
                JSON.stringify(eventData),
                topic
            ], {
                cwd: path.dirname(pyScript),
                stdio: ['ignore', 'pipe', 'pipe']
            });

            pyProcess.stdout.on('data', (d) => {
                const out = d.toString().trim();
                if (out.includes('SUCCESS')) {
                    console.log(`[Kafka] Gửi thành công tới topic ${topic}`);
                }
            });

            pyProcess.stderr.on('data', (d) => {
                // Không crash ứng dụng nếu Kafka broker tạm thời không khả dụng
                console.warn(`[Kafka Warning]:`, d.toString().trim());
            });
        } catch (err) {
            console.warn(`[Kafka Warning] Không thể gọi Python Kafka Producer:`, err.message);
        }
    }
}

module.exports = {
    sendKafkaEvent,
};
