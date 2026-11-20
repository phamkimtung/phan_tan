-- ============================================================
-- Shared DB migration: index phục vụ đọc điểm tiên quyết
-- Chạy: npm run migrate:shared
-- Idempotent: có thể chạy lại nhiều lần.
--
-- Evaluate Service đọc điểm của một sinh viên theo `ma_sv` rồi gom theo
-- `ma_mon`. Index covering cho phép index-only scan, tránh đọc bảng khi
-- hàng nghìn sinh viên check tiên quyết trong mùa đăng ký.
--
-- Bảng `ket_qua_hoc_tap` do seed/schema gốc tạo; migration này bỏ qua nếu
-- bảng chưa tồn tại để `migrate:shared` vẫn chạy được trên DB mới.
-- ============================================================

DO $$
BEGIN
    IF to_regclass('public.ket_qua_hoc_tap') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_kq_sv_mon_cover
            ON ket_qua_hoc_tap (ma_sv, ma_mon)
            INCLUDE (diem_so, trang_thai);
    END IF;
END $$;
