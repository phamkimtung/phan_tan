-- ============================================================
-- registration-service/migrations/002_concurrency_safety.sql
-- Chạy trên TỪNG Node DB (CNTT, KT, CK):
--   npm run migrate:reg
--
-- Idempotent: có thể chạy lại nhiều lần.
--
-- Mục đích:
--   1) Chặn tuyệt đối việc một sinh viên có 2 đăng ký còn hiệu lực
--      cho cùng một lớp (double-submit / race condition).
--   2) Thêm lớp bảo vệ cuối ở DB: không cho sĩ số vượt quá sĩ số tối đa
--      hoặc âm, kể cả khi có bug ở tầng ứng dụng.
-- ============================================================

-- ------------------------------------------------------------
-- 0) Kiểm tra dữ liệu bẩn trước khi tạo unique index.
--    Nếu câu dưới trả về dòng nào, cần xử lý các đăng ký trùng trước.
-- ------------------------------------------------------------
-- SELECT ma_sv, ma_lop, COUNT(*)
-- FROM dang_ky_hoc_phan
-- WHERE trang_thai IN ('PENDING','CONFIRMED')
-- GROUP BY ma_sv, ma_lop
-- HAVING COUNT(*) > 1;

-- ------------------------------------------------------------
-- 1) Mỗi sinh viên chỉ có tối đa 1 đăng ký còn hiệu lực / lớp.
--    Đây là chốt chặn quan trọng nhất chống oversell do double-submit.
-- ------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_dang_ky_active_sv_lop
    ON dang_ky_hoc_phan (ma_sv, ma_lop)
    WHERE trang_thai IN ('PENDING','CONFIRMED');

-- ------------------------------------------------------------
-- 2) Không cho sĩ số vượt quá sĩ số tối đa / bị âm.
-- ------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_no_oversell'
          AND conrelid = 'lop_hoc_phan'::regclass
    ) THEN
        ALTER TABLE lop_hoc_phan
            ADD CONSTRAINT chk_no_oversell
            CHECK (si_so_da_dang_ky <= si_so_toi_da);
    END IF;
END $$;

-- ------------------------------------------------------------
-- 3) Trigger bảo vệ cuối: bất kỳ UPDATE nào làm vượt sĩ số hoặc âm
--    đều bị từ chối ngay tại DB với lỗi rõ ràng.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION enforce_lop_slot_bounds()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.si_so_da_dang_ky > NEW.si_so_toi_da THEN
        RAISE EXCEPTION 'OVERSOLD: lop % da dang ky % > toi da %',
            NEW.ma_lop, NEW.si_so_da_dang_ky, NEW.si_so_toi_da
            USING ERRCODE = '23514';
    END IF;

    IF NEW.si_so_da_dang_ky < 0 OR NEW.si_so_con_lai < 0 THEN
        RAISE EXCEPTION 'INVALID_SLOT: lop % co si so am (da_dang_ky=%, con_lai=%)',
            NEW.ma_lop, NEW.si_so_da_dang_ky, NEW.si_so_con_lai
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lop_slot_bounds ON lop_hoc_phan;
CREATE TRIGGER trg_lop_slot_bounds
    BEFORE UPDATE ON lop_hoc_phan
    FOR EACH ROW
    EXECUTE FUNCTION enforce_lop_slot_bounds();

-- ------------------------------------------------------------
-- 4) Index phụ trợ cho truy vấn kiểm tra trùng môn / danh sách của SV.
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_dk_sv_active
    ON dang_ky_hoc_phan (ma_sv)
    WHERE trang_thai IN ('PENDING','CONFIRMED');
