-- ============================================================
-- Shared DB migration: DLQ cho Sync Consumer
-- Chạy: npm run migrate:shared
-- Idempotent: có thể chạy lại nhiều lần.
--
-- Mỗi event không xử lý được sau SYNC_MAX_RETRIES lần (hoặc lỗi cứng như
-- JSON hỏng / sai schema) được publish sang topic <topic>.dlq và ghi 1 dòng
-- ở đây. Nhờ vậy consumer có thể commit offset và chạy tiếp, không để một
-- event hỏng chặn cả partition.
-- ============================================================

CREATE TABLE IF NOT EXISTS dead_letter_event (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_topic      VARCHAR(200) NOT NULL,
    source_partition  INT,
    source_offset     BIGINT,
    dlq_topic         VARCHAR(200) NOT NULL,
    consumer          VARCHAR(100) NOT NULL,
    event_id          BIGINT,
    source_node       VARCHAR(50),
    ma_sv             VARCHAR(20),
    ma_lhp            VARCHAR(30),
    event_type        VARCHAR(50),
    reason            VARCHAR(50) NOT NULL
                      CHECK (reason IN ('INVALID_JSON', 'INVALID_EVENT', 'NON_RETRYABLE', 'MAX_RETRIES')),
    error_message     TEXT,
    attempts          INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    payload           JSONB,
    failed_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    replayed_at       TIMESTAMP,
    UNIQUE (source_topic, source_partition, source_offset, consumer)
);

CREATE INDEX IF NOT EXISTS idx_dlq_failed_at ON dead_letter_event (failed_at DESC);
CREATE INDEX IF NOT EXISTS idx_dlq_source_topic ON dead_letter_event (source_topic);
CREATE INDEX IF NOT EXISTS idx_dlq_ma_sv ON dead_letter_event (ma_sv);
CREATE INDEX IF NOT EXISTS idx_dlq_reason ON dead_letter_event (reason);

-- Bảng đếm nhanh số event DLQ theo topic/lý do.
CREATE OR REPLACE VIEW dlq_stats AS
SELECT
    source_topic,
    dlq_topic,
    reason,
    COUNT(*)::bigint      AS so_event,
    MIN(failed_at)        AS cu_nhat,
    MAX(failed_at)        AS moi_nhat
FROM dead_letter_event
GROUP BY source_topic, dlq_topic, reason;
