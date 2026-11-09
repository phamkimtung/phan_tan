-- ============================================================
-- registration-service/migrations/003_lost_update_deadlock.sql
-- Chạy trên TỪNG Node DB (CNTT, KT, CK):
--   npm run migrate:reg
--
-- Idempotent: có thể chạy lại nhiều lần.
--
-- Mục đích:
--   1) Chống LOST UPDATE: mỗi dòng có cột `version` tăng tự động.
--      Ứng dụng có thể đọc version rồi UPDATE ... WHERE version = $cũ;
--      nếu rowCount = 0 nghĩa là dòng đã bị transaction khác sửa trước.
--   2) Chống lệch cặp cột sĩ số: `si_so_con_lai` luôn được DB suy ra từ
--      `si_so_toi_da - si_so_da_dang_ky`, không phụ thuộc giá trị ứng dụng
--      đọc lên (loại bỏ read-modify-write trên hai cột).
--   3) Hỗ trợ phát hiện deadlock: transaction ngắn + lock_timeout đã có ở
--      tầng ứng dụng; migration này bổ sung cột/thống kê cần thiết.
--
-- Lưu ý: KHÔNG thay đổi dữ liệu nghiệp vụ, chỉ thêm cột/trigger.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Cột version + updated_at cho cả hai bảng.
-- ------------------------------------------------------------
ALTER TABLE lop_hoc_phan
    ADD COLUMN IF NOT EXISTS version BIGINT;
ALTER TABLE lop_hoc_phan
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;

ALTER TABLE dang_ky_hoc_phan
    ADD COLUMN IF NOT EXISTS version BIGINT;
ALTER TABLE dang_ky_hoc_phan
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;

UPDATE lop_hoc_phan      SET version = 0 WHERE version IS NULL;
UPDATE dang_ky_hoc_phan  SET version = 0 WHERE version IS NULL;

UPDATE lop_hoc_phan     SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL;
UPDATE dang_ky_hoc_phan SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL;

ALTER TABLE lop_hoc_phan
    ALTER COLUMN version    SET DEFAULT 0,
    ALTER COLUMN version    SET NOT NULL,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET NOT NULL;

ALTER TABLE dang_ky_hoc_phan
    ALTER COLUMN version    SET DEFAULT 0,
    ALTER COLUMN version    SET NOT NULL,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET NOT NULL;

-- ------------------------------------------------------------
-- 2) Trigger tăng version + updated_at trên MỌI UPDATE.
--    Ứng dụng không cần (và không nên) tự gán version khi UPDATE,
--    tránh việc vô tình ghi đè giá trị version của transaction khác.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bump_row_version()
RETURNS TRIGGER AS $$
BEGIN
    -- Chỉ tự tăng khi ứng dụng không tự gán version mới. Nhờ vậy cả hai
    -- cách viết (tự tăng trong SQL hoặc để trigger lo) đều đúng và không
    -- bao giờ tăng hai lần.
    IF NEW.version IS NOT DISTINCT FROM OLD.version THEN
        NEW.version := OLD.version + 1;
    END IF;
    NEW.updated_at := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lop_row_version ON lop_hoc_phan;
CREATE TRIGGER trg_lop_row_version
    BEFORE UPDATE ON lop_hoc_phan
    FOR EACH ROW
    EXECUTE FUNCTION bump_row_version();

DROP TRIGGER IF EXISTS trg_dk_row_version ON dang_ky_hoc_phan;
CREATE TRIGGER trg_dk_row_version
    BEFORE UPDATE ON dang_ky_hoc_phan
    FOR EACH ROW
    EXECUTE FUNCTION bump_row_version();

-- ------------------------------------------------------------
-- 3) Suy ra `si_so_con_lai` từ hai cột còn lại ngay tại DB.
--    Nhờ vậy dù ứng dụng có ghi giá trị đọc lên đã cũ, DB vẫn tự
--    tính lại -> không thể lost update làm lệch sĩ số.
--    Tên trigger cố tình bắt đầu bằng `trg_lop_a_` để PostgreSQL chạy nó
--    TRƯỚC `trg_lop_slot_bounds` và `trg_lop_row_version` (thứ tự alphabet),
--    nhờ đó bước kiểm tra biên luôn thấy giá trị sĩ số đã được suy ra.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION derive_lop_slot_counters()
RETURNS TRIGGER AS $$
BEGIN
    NEW.si_so_con_lai := NEW.si_so_toi_da - NEW.si_so_da_dang_ky;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lop_a_derive_slots ON lop_hoc_phan;
DROP TRIGGER IF EXISTS trg_lop_slot_derive ON lop_hoc_phan;
CREATE TRIGGER trg_lop_a_derive_slots
    BEFORE UPDATE ON lop_hoc_phan
    FOR EACH ROW
    EXECUTE FUNCTION derive_lop_slot_counters();

-- ------------------------------------------------------------
-- 4) Index hỗ trợ khóa theo thứ tự và truy vấn trạng thái.
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_dk_lop_active
    ON dang_ky_hoc_phan (ma_lop, ma_sv)
    WHERE trang_thai IN ('PENDING','CONFIRMED');

CREATE INDEX IF NOT EXISTS idx_dk_pending
    ON dang_ky_hoc_phan (ma_lop)
    WHERE trang_thai = 'PENDING';
