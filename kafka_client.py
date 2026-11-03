import os
import json
from pathlib import Path
from kafka import KafkaProducer
from dotenv import load_dotenv

# Load biến môi trường
current_dir = Path(__file__).resolve().parent
for p in [current_dir / '.env', current_dir.parent.parent / '.env', current_dir.parent.parent / 'services' / 'auth-service' / '.env']:
    if p.exists():
        load_dotenv(p)
        break

def get_cafile_path():
    candidates = [
        current_dir.parent / 'certs' / 'ca.pem',
        current_dir / 'ca.pem',
        current_dir.parent.parent / 'ca.pem'
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    return './ca.pem'

def get_kafka_producer():
    return KafkaProducer(
        bootstrap_servers=os.getenv('KAFKA_BOOTSTRAP_SERVERS'),
        security_protocol='SASL_SSL',
        sasl_mechanism='SCRAM-SHA-256',
        sasl_plain_username=os.getenv('KAFKA_USER'),
        sasl_plain_password=os.getenv('KAFKA_PASSWORD'),
        ssl_cafile=get_cafile_path(),
        value_serializer=lambda v: json.dumps(v).encode('utf-8')
    )

# Hàm gửi sự kiện
def send_event(topic, event_data):
    producer = get_kafka_producer()
    producer.send(topic, event_data)
    producer.flush() # Đảm bảo tin nhắn được gửi đi ngay lập tức
