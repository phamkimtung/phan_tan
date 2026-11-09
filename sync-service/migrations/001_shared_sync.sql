-- ============================================================
-- Shared DB migration: read-model đồng bộ đăng ký qua Kafka
-- Chạy: npm run migrate --prefix sync-service
-- Idempotent: có thể chạy lại nhiều lần.
-- ============================================================

-- 1. Read-model đăng ký trên Shared DB.
--    Gateway/consumer dùng ma_lhp cho khớp quy ước Shared DB hiện tại.
CREATE TABLE IF NOT EXISTS dang_ky_hoc_phan (
    ma_sv           VARCHAR(20) NOT NULL,
    ma_lhp          VARCHAR(30) NOT NULL,
    ma_mon          VARCHAR(20),
    ma_khoa         VARCHAR(10),
    hoc_ky          VARCHAR(10),
    nam_hoc         VARCHAR(10),
    ngay_dang_ky    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','CONFIRMED','CANCELLED')),
    thoi_gian_huy   TIMESTAMP,
    source_node     VARCHAR(50),
    last_event_id   BIGINT,
    synced_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ma_sv, ma_lhp)
);

-- 2. Bổ sung cột cho bảng đã tồn tại từ phiên bản trước.
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS ma_khoa VARCHAR(10);
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS hoc_ky VARCHAR(10);
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS nam_hoc VARCHAR(10);
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS thoi_gian_huy TIMESTAMP;
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS source_node VARCHAR(50);
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS last_event_id BIGINT;
ALTER TABLE dang_ky_hoc_phan ADD COLUMN IF NOT EXISTS synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Event cũ có thể thiếu ma_mon; nới NOT NULL để consumer vẫn ghi được.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'dang_ky_hoc_phan'
          AND column_name = 'ma_mon'
          AND is_nullable = 'NO'
    ) THEN
        ALTER TABLE dang_ky_hoc_phan ALTER COLUMN ma_mon DROP NOT NULL;
    END IF;
END $$;

-- 3. Đảm bảo có unique key cho ON CONFLICT (ma_sv, ma_lhp).
CREATE UNIQUE INDEX IF NOT EXISTS uq_shared_dang_ky_sv_lhp
    ON dang_ky_hoc_phan (ma_sv, ma_lhp);

CREATE INDEX IF NOT EXISTS idx_shared_dk_sv ON dang_ky_hoc_phan (ma_sv);
CREATE INDEX IF NOT EXISTS idx_shared_dk_lhp ON dang_ky_hoc_phan (ma_lhp);
CREATE INDEX IF NOT EXISTS idx_shared_dk_trang_thai ON dang_ky_hoc_phan (trang_thai);
CREATE INDEX IF NOT EXISTS idx_shared_dk_synced_at ON dang_ky_hoc_phan (synced_at);

-- 4. Bảng dedupe event (consumer idempotent).
CREATE TABLE IF NOT EXISTS processed_event (
    nguon_node    VARCHAR(50) NOT NULL,
    event_id      BIGINT NOT NULL,
    consumer      VARCHAR(50) NOT NULL,
    processed_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (nguon_node, event_id, consumer)
);
