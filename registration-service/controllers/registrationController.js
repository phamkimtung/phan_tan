// registration-service/controllers/registrationController.js
const crypto = require('crypto');
const { pool, NODE_NAME } = require('../config/db');

// Payload outbox dùng chung: chứa đủ dữ liệu để consumer ghi projection sang Shared DB.
function buildOutboxPayload(registration) {
    return {
        ma_gd: registration.ma_gd,
        ma_sv: registration.ma_sv,
        ma_lop: registration.ma_lop,
        ma_mon: registration.ma_mon,
        ma_khoa: registration.ma_khoa || NODE_NAME,
        hoc_ky: registration.hoc_ky,
        nam_hoc: registration.nam_hoc,
        trang_thai: registration.trang_thai,
        thoi_gian_dang_ky: registration.thoi_gian_dang_ky || new Date().toISOString(),
        thoi_gian_huy: registration.thoi_gian_huy || null,
        node: NODE_NAME,
    };
}

// ============================================================
// 1. Lấy danh sách lớp đang mở (cho Aggregator gọi)
// GET /internal/classes
// ============================================================
async function getInternalClasses(req, res) {
    try {
        const result = await pool.query(`
            SELECT
                l.ma_lop,
                l.ma_mon,
                m.ten_mon,
                m.so_tin_chi,
                l.ma_khoa,
                l.ma_gv,
                g.ho_ten          AS giang_vien,
                l.hoc_ky,
                l.nam_hoc,
                l.si_so_toi_da,
                l.si_so_da_dang_ky,
                l.si_so_con_lai,
                l.phong_hoc,
                l.trang_thai,
                COALESCE(
                    (SELECT json_agg(json_build_object(
                                'thu', lh.thu,
                                'tiet_bat_dau', lh.tiet_bat_dau,
                                'tiet_ket_thuc', lh.tiet_ket_thuc,
                                'phong_hoc', lh.phong_hoc
                            ) ORDER BY lh.thu, lh.tiet_bat_dau)
                     FROM lich_hoc lh WHERE lh.ma_lop = l.ma_lop),
                    '[]'::json
                ) AS lich_hoc
            FROM lop_hoc_phan l
            LEFT JOIN mon_hoc   m ON m.ma_mon = l.ma_mon
            LEFT JOIN giang_vien g ON g.ma_gv = l.ma_gv
            WHERE l.trang_thai = 'MO'
            ORDER BY l.ma_lop
        `);
        res.json({ node: NODE_NAME, data: result.rows });
    } catch (err) {
        console.error('[getInternalClasses]', err);
        res.status(500).json({ error: `Lỗi DB Node ${NODE_NAME}: ${err.message}` });
    }
}

// ============================================================
// 2. Lấy các lớp SV đang giữ chỗ hoặc đã xác nhận tại node này
// GET /internal/my-classes?ma_sv=...
// ============================================================
async function getInternalMyClasses(req, res) {
    const maSv = req.headers['x-user-ma-sv'] || req.query.ma_sv;
    if (!maSv) return res.status(400).json({ error: 'Thiếu mã SV.' });

    try {
        const result = await pool.query(`
            SELECT
                dk.id,
                dk.ma_gd,
                dk.ma_lop,
                dk.trang_thai,
                dk.thoi_gian_dang_ky,
                l.ma_mon,
                m.ten_mon,
                m.so_tin_chi,
                l.ma_khoa,
                l.ma_gv,
                g.ho_ten          AS giang_vien,
                l.hoc_ky,
                l.nam_hoc,
                COALESCE(
                    (SELECT json_agg(json_build_object(
                                'thu', lh.thu,
                                'tiet_bat_dau', lh.tiet_bat_dau,
                                'tiet_ket_thuc', lh.tiet_ket_thuc,
                                'phong_hoc', lh.phong_hoc
                            ) ORDER BY lh.thu, lh.tiet_bat_dau)
                     FROM lich_hoc lh WHERE lh.ma_lop = l.ma_lop),
                    '[]'::json
                ) AS lich_hoc
            FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
            LEFT JOIN mon_hoc    m ON m.ma_mon = l.ma_mon
            LEFT JOIN giang_vien g ON g.ma_gv = l.ma_gv
            WHERE dk.ma_sv = $1 AND dk.trang_thai IN ('PENDING','CONFIRMED')
            ORDER BY dk.thoi_gian_dang_ky DESC
        `, [maSv]);
        res.json({ node: NODE_NAME, data: result.rows });
    } catch (err) {
        console.error('[getInternalMyClasses]', err);
        res.status(500).json({ error: err.message });
    }
}

// ============================================================
// 3. Giữ slot + ghi đăng ký + outbox (transaction)
// POST /internal/register  body: { ma_lop }
// ============================================================
async function internalRegister(req, res) {
    const maSv = req.headers['x-user-ma-sv'] || req.body.ma_sv;
    const { ma_lop } = req.body;
    const maGd = crypto.randomUUID();

    if (!maSv || !ma_lop) {
        return res.status(400).json({ error: 'Thiếu mã SV hoặc mã lớp.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Lấy thông tin lớp + kiểm tra tồn tại
        const infoRes = await client.query(`
            SELECT ma_mon, ma_khoa, hoc_ky, nam_hoc, trang_thai
            FROM lop_hoc_phan WHERE ma_lop = $1
        `, [ma_lop]);
        if (infoRes.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Lớp không tồn tại.' });
        }
        const info = infoRes.rows[0];

        // Check đăng ký trùng lớp này
        const dup = await client.query(`
            SELECT 1 FROM dang_ky_hoc_phan
            WHERE ma_sv = $1 AND ma_lop = $2
              AND trang_thai IN ('PENDING','CONFIRMED')
        `, [maSv, ma_lop]);
        if (dup.rowCount > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Bạn đã đăng ký lớp này rồi.' });
        }

        // Check đăng ký trùng môn (cùng node)
        const dupMon = await client.query(`
            SELECT dk.ma_lop FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
            WHERE dk.ma_sv = $1 AND l.ma_mon = $2
              AND dk.trang_thai IN ('PENDING','CONFIRMED')
        `, [maSv, info.ma_mon]);
        if (dupMon.rowCount > 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                error: `Bạn đã đăng ký môn ${info.ma_mon} ở lớp ${dupMon.rows[0].ma_lop}. Hãy hủy lớp cũ trước.`
            });
        }

        // Reserve slot (atomic, giữ CHECK constraint si_so_da_dang_ky + si_so_con_lai = si_so_toi_da)
        const reserve = await client.query(`
            UPDATE lop_hoc_phan
            SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
                si_so_con_lai    = si_so_con_lai    - 1,
                version          = version + 1,
                updated_at       = CURRENT_TIMESTAMP
            WHERE ma_lop = $1
              AND trang_thai = 'MO'
              AND si_so_con_lai > 0
            RETURNING ma_lop
        `, [ma_lop]);
        if (reserve.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Lớp đã hết chỗ hoặc đã đóng.' });
        }

        // Ghi slot đang giữ; hoàn tất đăng ký bằng thao tác xác nhận hàng loạt.
        const inserted = await client.query(`
            INSERT INTO dang_ky_hoc_phan
                (ma_gd, ma_sv, ma_lop, hoc_ky, nam_hoc, trang_thai, han_giu_cho)
            VALUES ($1, $2, $3, $4, $5, 'PENDING', NULL)
            RETURNING thoi_gian_dang_ky
        `, [maGd, maSv, ma_lop, info.hoc_ky, info.nam_hoc]);

        // Outbox event (cùng transaction) — Outbox Publisher sẽ đẩy lên Kafka.
        await client.query(`
            INSERT INTO outbox_event
                (aggregate_type, aggregate_id, event_type, payload, trang_thai)
            VALUES ('DANG_KY', $1, 'COURSE_HELD', $2::jsonb, 'PENDING')
        `, [maGd, JSON.stringify(buildOutboxPayload({
            ma_gd: maGd,
            ma_sv: maSv,
            ma_lop,
            ma_mon: info.ma_mon,
            ma_khoa: info.ma_khoa,
            hoc_ky: info.hoc_ky,
            nam_hoc: info.nam_hoc,
            trang_thai: 'PENDING',
            thoi_gian_dang_ky: inserted.rows[0]?.thoi_gian_dang_ky,
        }))]);

        await client.query('COMMIT');

        return res.json({
            ok: true,
            ma_gd: maGd,
            trang_thai: 'PENDING',
            message: `Đã giữ chỗ lớp ${ma_lop} tại khoa ${NODE_NAME}.`,
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[internalRegister]', err);
        return res.status(500).json({ error: 'Lỗi giao dịch: ' + err.message });
    } finally {
        client.release();
    }
}

// ============================================================
// 4. Xác nhận tất cả slot đang giữ trên node này trong một transaction
// POST /confirm-batch  body: { ma_lop: [] }
// ============================================================
async function internalConfirmBatch(req, res) {
    const maSv = req.headers['x-user-ma-sv'] || req.body.ma_sv;
    const maLops = Array.isArray(req.body.ma_lop) ? [...new Set(req.body.ma_lop)] : [];
    if (!maSv || maLops.length === 0 || maLops.some(maLop => typeof maLop !== 'string')) {
        return res.status(400).json({ error: 'Thiếu mã SV hoặc danh sách lớp cần xác nhận.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const registrations = await client.query(`
            SELECT dk.ma_gd, dk.ma_lop, dk.trang_thai, dk.hoc_ky, dk.nam_hoc,
                   dk.thoi_gian_dang_ky, l.ma_mon, l.ma_khoa
            FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
            WHERE dk.ma_sv = $1 AND dk.ma_lop = ANY($2::varchar[])
              AND dk.trang_thai IN ('PENDING','CONFIRMED')
            FOR UPDATE OF dk
        `, [maSv, maLops]);

        if (registrations.rowCount !== maLops.length) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Một hoặc nhiều lớp không có slot đang giữ để xác nhận.' });
        }

        const pending = registrations.rows.filter(row => row.trang_thai === 'PENDING');
        for (const row of pending) {
            await client.query(`
                UPDATE dang_ky_hoc_phan
                SET trang_thai = 'CONFIRMED', han_giu_cho = NULL
                WHERE ma_gd = $1
            `, [row.ma_gd]);
            await client.query(`
                INSERT INTO outbox_event
                    (aggregate_type, aggregate_id, event_type, payload, trang_thai)
                VALUES ('DANG_KY', $1, 'COURSE_REGISTERED', $2::jsonb, 'PENDING')
            `, [row.ma_gd, JSON.stringify(buildOutboxPayload({
                ma_gd: row.ma_gd,
                ma_sv: maSv,
                ma_lop: row.ma_lop,
                ma_mon: row.ma_mon,
                ma_khoa: row.ma_khoa,
                hoc_ky: row.hoc_ky,
                nam_hoc: row.nam_hoc,
                trang_thai: 'CONFIRMED',
                thoi_gian_dang_ky: row.thoi_gian_dang_ky,
            }))]);
        }

        await client.query('COMMIT');

        return res.json({
            ok: true,
            trang_thai: 'CONFIRMED',
            ma_lop: maLops,
            message: `Đã xác nhận ${pending.length} lớp tại khoa ${NODE_NAME}.`,
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[internalConfirmBatch]', err);
        return res.status(500).json({ error: 'Lỗi xác nhận đăng ký: ' + err.message });
    } finally {
        client.release();
    }
}

// ============================================================
// 5. Hủy đăng ký (idempotent, hoàn slot đúng 1 lần)
// POST /internal/cancel  body: { ma_lop }
// ============================================================
async function internalCancel(req, res) {
    const maSv = req.headers['x-user-ma-sv'] || req.body.ma_sv;
    const { ma_lop } = req.body;

    if (!maSv || !ma_lop) {
        return res.status(400).json({ error: 'Thiếu mã SV hoặc mã lớp.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Chỉ UPDATE khi đang PENDING/CONFIRMED -> rowCount=0 nếu gửi lặp.
        // Dùng CTE để lấy luôn thông tin môn/khoa cho payload outbox.
        const cancelRes = await client.query(`
            WITH cancelled AS (
                UPDATE dang_ky_hoc_phan
                SET trang_thai    = 'CANCELLED',
                    thoi_gian_huy = CURRENT_TIMESTAMP
                WHERE ma_sv = $1 AND ma_lop = $2
                  AND trang_thai IN ('PENDING','CONFIRMED')
                RETURNING ma_gd, ma_lop, hoc_ky, nam_hoc,
                          thoi_gian_dang_ky, thoi_gian_huy
            )
            SELECT c.*, l.ma_mon, l.ma_khoa
            FROM cancelled c
            JOIN lop_hoc_phan l ON l.ma_lop = c.ma_lop
        `, [maSv, ma_lop]);

        if (cancelRes.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Không có đăng ký còn hiệu lực để hủy.' });
        }

        const registration = cancelRes.rows[0];
        const maGd = registration.ma_gd;

        // Hoàn slot (đồng thời 2 cột để thỏa CHECK)
        await client.query(`
            UPDATE lop_hoc_phan
            SET si_so_da_dang_ky = si_so_da_dang_ky - 1,
                si_so_con_lai    = si_so_con_lai    + 1,
                version          = version + 1,
                updated_at       = CURRENT_TIMESTAMP
            WHERE ma_lop = $1
        `, [ma_lop]);

        // Outbox — publisher sẽ đẩy COURSE_CANCELLED lên Kafka.
        await client.query(`
            INSERT INTO outbox_event
                (aggregate_type, aggregate_id, event_type, payload, trang_thai)
            VALUES ('DANG_KY', $1, 'COURSE_CANCELLED', $2::jsonb, 'PENDING')
        `, [maGd, JSON.stringify(buildOutboxPayload({
            ma_gd: registration.ma_gd,
            ma_sv: maSv,
            ma_lop: registration.ma_lop,
            ma_mon: registration.ma_mon,
            ma_khoa: registration.ma_khoa,
            hoc_ky: registration.hoc_ky,
            nam_hoc: registration.nam_hoc,
            trang_thai: 'CANCELLED',
            thoi_gian_dang_ky: registration.thoi_gian_dang_ky,
            thoi_gian_huy: registration.thoi_gian_huy,
        }))]);

        await client.query('COMMIT');

        return res.json({ ok: true, message: `Hủy đăng ký lớp ${ma_lop} thành công.` });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[internalCancel]', err);
        return res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
}

module.exports = {
    getInternalClasses,
    getInternalMyClasses,
    internalRegister,
    internalConfirmBatch,
    internalCancel,
};