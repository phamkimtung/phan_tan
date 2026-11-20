-- ============================================================
-- registration-service/migrations/005_outbox_cleanup_index.sql
-- Chạy trên TỪNG Node DB: npm run migrate:reg
-- Idempotent.
--
-- 1) Index cho backfill: tìm event mới nhất theo aggregate_id (ma_gd).
-- 2) Index cho cleanup outbox: quét nhanh event SENT theo sent_at.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_outbox_aggregate
    ON outbox_event (aggregate_id, id DESC);

CREATE INDEX IF NOT EXISTS idx_outbox_sent_at
    ON outbox_event (sent_at)
    WHERE trang_thai = 'SENT';
