-- ============================================================
-- registration-service/migrations/004_hold_expiry.sql
-- Chạy trên TỪNG Node DB (CNTT, KT, CK):
--   npm run migrate:reg
--
-- Idempotent: có thể chạy lại nhiều lần.
--
-- Mục đích:
--   1) Bảo đảm mọi đăng ký PENDING đều có hạn giữ chỗ `han_giu_cho`.
--   2) Backfill các bản ghi PENDING cũ (do code trước đây insert NULL)
--      theo thời điểm đăng ký + 5 phút.
--   3) Thêm trigger phòng thủ: nếu một writer cũ/khác insert PENDING mà
--      không truyền han_giu_cho, DB tự gán hạn mặc định 5 phút. Nhờ vậy
--      hold không bao giờ tồn tại vô hạn và job dọn dẹp luôn tìm thấy.
--   4) Index phục vụ quét hold quá hạn.
--
-- Lưu ý: 5 phút ở đây là giá trị mặc định của DB. Ứng dụng luôn truyền
-- `HOLD_TTL_MINUTES` tường minh khi insert; trigger chỉ là lưới an toàn.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Cột hạn giữ chỗ (đã có trong schema gốc, thêm IF NOT EXISTS để an toàn).
-- ------------------------------------------------------------
ALTER TABLE dang_ky_hoc_phan
    ADD COLUMN IF NOT EXISTS han_giu_cho TIMESTAMP;

-- ------------------------------------------------------------
-- 2) Backfill PENDING cũ chưa có hạn.
-- ------------------------------------------------------------
UPDATE dang_ky_hoc_phan
SET han_giu_cho = thoi_gian_dang_ky + INTERVAL '5 minutes'
WHERE trang_thai = 'PENDING'
  AND han_giu_cho IS NULL;

-- ------------------------------------------------------------
-- 3) Trigger lưới an toàn cho writer cũ/khác.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_pending_hold_expiry()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.trang_thai = 'PENDING' AND NEW.han_giu_cho IS NULL THEN
        NEW.han_giu_cho := COALESCE(NEW.thoi_gian_dang_ky, CURRENT_TIMESTAMP)
            + INTERVAL '5 minutes';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_dk_set_hold_expiry ON dang_ky_hoc_phan;
CREATE TRIGGER trg_dk_set_hold_expiry
    BEFORE INSERT OR UPDATE ON dang_ky_hoc_phan
    FOR EACH ROW
    EXECUTE FUNCTION set_pending_hold_expiry();

-- ------------------------------------------------------------
-- 4) Index quét hold quá hạn (partial index: chỉ PENDING).
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_dk_pending_het_han
    ON dang_ky_hoc_phan (han_giu_cho)
    WHERE trang_thai = 'PENDING';

-- Index hỗ trợ dọn hold theo từng sinh viên trong transaction đăng ký.
CREATE INDEX IF NOT EXISTS idx_dk_sv_pending_het_han
    ON dang_ky_hoc_phan (ma_sv, han_giu_cho)
    WHERE trang_thai = 'PENDING';
