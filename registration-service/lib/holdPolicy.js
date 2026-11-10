// registration-service/lib/holdPolicy.js
// ------------------------------------------------------------------
// Chính sách giữ chỗ PENDING:
//   - Mỗi lần giữ chỗ có hạn `han_giu_cho` (mặc định 5 phút).
//   - Hết hạn mà chưa xác nhận -> chuyển CANCELLED, hoàn slot DB + outbox.
//   - Mọi thao tác cần kiểm tra trùng (đăng ký / xác nhận) đều gọi
//     expireStudentHoldsTx() trong CÙNG transaction, trước khi kiểm tra
//     trùng. Nhờ vậy hold hết hạn không thể chặn đăng ký lại và cũng không
//     thể bị "hồi sinh" thành CONFIRMED. Hủy không cần bước này vì chỉ dùng
//     compare-and-set trên đúng một lớp; hold quá hạn do job nền dọn.
//
// Thứ tự khóa: advisory theo SV -> lop_hoc_phan -> dang_ky_hoc_phan -> outbox.
// Helper này chỉ được gọi sau khi transaction đã khóa SV và giữ nguyên thứ tự
// trên cho từng lớp (sắp xếp theo ma_lop) để tránh deadlock.
// ------------------------------------------------------------------
const { NODE_NAME } = require('../config/db');
const { buildOutboxPayload } = require('./outboxPayload');

const configuredTtl = Number(process.env.HOLD_TTL_MINUTES || 5);
const HOLD_TTL_MINUTES = Number.isFinite(configuredTtl) && configuredTtl > 0
    ? configuredTtl
    : 5;

function holdTtlMinutes() {
    return HOLD_TTL_MINUTES;
}

// Điều kiện hết hạn dùng chung cho job và các transaction nghiệp vụ.
// COALESCE xử lý dữ liệu cũ chưa có han_giu_cho (migration 004 sẽ backfill).
const EXPIRED_PREDICATE = `
    COALESCE(han_giu_cho, thoi_gian_dang_ky + ($TTL::numeric * INTERVAL '1 minute'))
        <= CURRENT_TIMESTAMP
`;

/**
 * Hủy toàn bộ hold PENDING đã hết hạn của một sinh viên trong transaction
 * hiện tại. Hàm KHÔNG tự COMMIT/ROLLBACK và KHÔNG gọi Redis (Redis chỉ được
 * hoàn sau khi transaction commit, tránh hoàn slot cho một thay đổi bị rollback).
 *
 * @param {import('pg').PoolClient} client
 * @param {string} maSv
 * @returns {Promise<Array<object>>} danh sách hold vừa hủy (để caller hoàn Redis/cache)
 */
async function expireStudentHoldsTx(client, maSv) {
    const expiredRes = await client.query(`
        SELECT ma_gd, ma_lop, hoc_ky, nam_hoc, thoi_gian_dang_ky
        FROM dang_ky_hoc_phan
        WHERE ma_sv = $1
          AND trang_thai = 'PENDING'
          AND ${EXPIRED_PREDICATE.replace('$TTL', '$2')}
        ORDER BY ma_lop, ma_gd
    `, [maSv, HOLD_TTL_MINUTES]);

    const expired = [];
    for (const row of expiredRes.rows) {
        // Khóa lớp TRƯỚC khi sửa đăng ký: mọi writer (đăng ký/hủy) đều khóa
        // lop_hoc_phan trước rồi mới tới dang_ky_hoc_phan/outbox.
        const classRes = await client.query(`
            SELECT ma_mon, ma_khoa
            FROM lop_hoc_phan
            WHERE ma_lop = $1
            FOR UPDATE
        `, [row.ma_lop]);

        // Compare-and-set: chỉ hủy khi vẫn còn PENDING và đã hết hạn.
        // Nếu transaction khác đã xác nhận/hủy trước, rowCount = 0.
        const updated = await client.query(`
            UPDATE dang_ky_hoc_phan
            SET trang_thai    = 'CANCELLED',
                thoi_gian_huy = CURRENT_TIMESTAMP,
                han_giu_cho   = NULL
            WHERE ma_gd = $1
              AND trang_thai = 'PENDING'
              AND ${EXPIRED_PREDICATE.replace('$TTL', '$2')}
            RETURNING ma_gd, ma_lop, hoc_ky, nam_hoc,
                      thoi_gian_dang_ky, thoi_gian_huy
        `, [row.ma_gd, HOLD_TTL_MINUTES]);
        if (updated.rowCount === 0) continue;

        const registration = updated.rows[0];
        const classInfo = classRes.rows[0] || {};

        // Hoàn slot bằng phép trừ tương đối (atomic). Trigger
        // trg_lop_a_derive_slots sẽ tự tính lại si_so_con_lai.
        await client.query(`
            UPDATE lop_hoc_phan
            SET si_so_da_dang_ky = si_so_da_dang_ky - 1,
                si_so_con_lai    = si_so_con_lai    + 1,
                version          = version + 1,
                updated_at       = CURRENT_TIMESTAMP
            WHERE ma_lop = $1
              AND si_so_da_dang_ky > 0
        `, [registration.ma_lop]);

        // Outbox: consumer ghi CANCELLED sang Shared DB read-model.
        await client.query(`
            INSERT INTO outbox_event
                (aggregate_type, aggregate_id, event_type, payload, trang_thai)
            VALUES ('DANG_KY', $1, 'COURSE_CANCELLED', $2::jsonb, 'PENDING')
        `, [registration.ma_gd, JSON.stringify(buildOutboxPayload({
            ma_gd: registration.ma_gd,
            ma_sv: maSv,
            ma_lop: registration.ma_lop,
            ma_mon: classInfo.ma_mon,
            ma_khoa: classInfo.ma_khoa,
            hoc_ky: registration.hoc_ky,
            nam_hoc: registration.nam_hoc,
            trang_thai: 'CANCELLED',
            thoi_gian_dang_ky: registration.thoi_gian_dang_ky,
            thoi_gian_huy: registration.thoi_gian_huy,
        }))]);

        expired.push({
            ...registration,
            ma_sv: maSv,
            ma_mon: classInfo.ma_mon,
            ma_khoa: classInfo.ma_khoa,
        });
    }

    return expired;
}

module.exports = {
    HOLD_TTL_MINUTES,
    holdTtlMinutes,
    expireStudentHoldsTx,
    EXPIRED_PREDICATE,
};
