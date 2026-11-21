-- 003_registration_request.sql
-- Hàng đợi BỀN BỈ cho yêu cầu đăng ký khi node quá tải/tạm thời không xử lý được.
-- Shared DB là nguồn sự thật; Kafka chỉ là tín hiệu đánh thức worker.
-- Worker vẫn quét định kỳ nên rớt Kafka KHÔNG làm mất yêu cầu.
CREATE TABLE IF NOT EXISTS registration_request (
    request_id        UUID PRIMARY KEY,
    idempotency_key   VARCHAR(200) NOT NULL UNIQUE,
    ma_sv             VARCHAR(20)  NOT NULL,
    ma_lop            VARCHAR(30)  NOT NULL,
    ma_khoa           VARCHAR(10),
    hoc_ky            VARCHAR(10),
    nam_hoc           VARCHAR(10),
    request_type      VARCHAR(20)  NOT NULL DEFAULT 'REGISTER',
    status            VARCHAR(20)  NOT NULL DEFAULT 'QUEUED'
                      CHECK (status IN ('QUEUED','PROCESSING','SUCCEEDED','FAILED')),
    attempts          INT          NOT NULL DEFAULT 0,
    next_attempt_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_at         TIMESTAMP,
    response          JSONB,
    error             TEXT,
    created_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_regreq_pending
    ON registration_request (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_regreq_sv
    ON registration_request (ma_sv);
