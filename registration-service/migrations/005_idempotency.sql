-- 005_idempotency.sql
-- Lưu response của các POST nội bộ để Gateway retry an toàn sang node phụ.
-- Bảng nằm trong NODE DB (mỗi khoa tự migrate), chính/phụ cùng DB -> replay được.
CREATE TABLE IF NOT EXISTS idempotency_record (
    node_name    VARCHAR(20)  NOT NULL,
    idem_key     VARCHAR(200) NOT NULL,
    fingerprint  VARCHAR(64)  NOT NULL,
    status       INT          NOT NULL,
    response     JSONB        NOT NULL,
    created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP + INTERVAL '24 hours',
    PRIMARY KEY (node_name, idem_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at
    ON idempotency_record (expires_at);
