// registration-service/controllers/registrationController.js
const { pools, nodePoolByKhoa } = require('../config/db');
const { sendKafkaEvent } = require('../config/kafka');

/**
 * Chọn Database Pool phù hợp:
 * Ưu tiên Pool của khoa nếu có, fallback về Shared DB
 */
function getTargetPool(maKhoa) {
    if (maKhoa && nodePoolByKhoa[maKhoa.toUpperCase()]) {
        return nodePoolByKhoa[maKhoa.toUpperCase()];
    }
    return pools.shared;
}

/**
 * 1. Lấy danh sách các đợt đăng ký đang mở
 * GET /api/registration/periods
 */
async function getRegistrationPeriods(req, res) {
    try {
        const pool = pools.shared;
        const result = await pool.query(`
            SELECT id, hoc_ky, nam_hoc, thoi_gian_bat_dau, thoi_gian_ket_thuc, trang_thai, ghi_chu
            FROM dot_dang_ky
            ORDER BY id DESC
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('[getRegistrationPeriods]', err);
        res.status(500).json({ error: 'Lỗi khi lấy thông tin đợt đăng ký.' });
    }
}

/**
 * 2. Lấy danh mục môn học mở đăng ký
 * GET /api/registration/courses?ma_khoa=...
 */
async function getCourses(req, res) {
    try {
        const { ma_khoa } = req.query;
        let query = `
            SELECT d.ma_mon, d.ten_mon, d.so_tin_chi, d.ma_khoa, d.trang_thai, k.ten_khoa
            FROM danh_muc_mon_hoc d
            LEFT JOIN khoa k ON d.ma_khoa = k.ma_khoa
            WHERE d.trang_thai = 'ACTIVE'
        `;
        const params = [];
        if (ma_khoa) {
            params.push(ma_khoa.toUpperCase());
            query += ` AND d.ma_khoa = $1`;
        }
        query += ` ORDER BY d.ma_mon ASC`;

        const result = await pools.shared.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('[getCourses]', err);
        res.status(500).json({ error: 'Lỗi khi tải danh sách môn học.' });
    }
}

/**
 * 3. Lấy danh sách các lớp học phần
 * GET /api/registration/classes?ma_mon=...&ma_khoa=...
 */
async function getClasses(req, res) {
    try {
        const { ma_mon, ma_khoa } = req.query;
        const pool = getTargetPool(ma_khoa);

        let query = `
            SELECT l.ma_lhp, l.ma_mon, l.ten_lhp, l.ma_khoa, l.giang_vien,
                   l.thu, l.tiet_bat_dau, l.tiet_ket_thuc, l.phong_hoc,
                   l.so_luong_toi_da, l.so_luong_hien_tai, l.hoc_ky, l.nam_hoc, l.trang_thai,
                   (l.so_luong_toi_da - l.so_luong_hien_tai) AS con_lai
            FROM lop_hoc_phan l
            WHERE l.trang_thai = 'OPEN'
        `;
        const params = [];
        if (ma_mon) {
            params.push(ma_mon);
            query += ` AND l.ma_mon = $${params.length}`;
        }
        if (ma_khoa) {
            params.push(ma_khoa.toUpperCase());
            query += ` AND l.ma_khoa = $${params.length}`;
        }
        query += ` ORDER BY l.ma_lhp ASC`;

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('[getClasses]', err);
        res.status(500).json({ error: 'Lỗi khi tải danh sách lớp học phần.' });
    }
}

/**
 * 4. Đăng ký một lớp học phần
 * POST /api/registration/register
 * Body: { ma_lhp: string, ma_sv?: string }
 */
async function registerCourse(req, res) {
    const maSv = req.user?.ma_sv || req.body?.ma_sv;
    const { ma_lhp } = req.body || {};

    if (!maSv) {
        return res.status(400).json({ error: 'Thiếu mã sinh viên.' });
    }
    if (!ma_lhp) {
        return res.status(400).json({ error: 'Vui lòng chọn lớp học phần cần đăng ký.' });
    }

    // Dùng pool Shared hoặc Node tương ứng
    const pool = pools.shared;
    const client = await pool.connect();

    try {
        // --- BƯỚC 1: Kiểm tra thông tin lớp học phần ---
        const lhpRes = await client.query(
            `SELECT * FROM lop_hoc_phan WHERE ma_lhp = $1`,
            [ma_lhp]
        );
        if (lhpRes.rowCount === 0) {
            client.release();
            return res.status(404).json({ error: 'Lớp học phần không tồn tại.' });
        }
        const lhp = lhpRes.rows[0];

        if (lhp.trang_thai !== 'OPEN') {
            client.release();
            return res.status(400).json({ error: 'Lớp học phần này hiện không mở đăng ký.' });
        }

        // --- BƯỚC 2: Kiểm tra xem đã đăng ký lớp này chưa ---
        const checkRegistered = await client.query(
            `SELECT * FROM dang_ky_hoc_phan WHERE ma_sv = $1 AND ma_lhp = $2 AND trang_thai = 'THANH_CONG'`,
            [maSv, ma_lhp]
        );
        if (checkRegistered.rowCount > 0) {
            client.release();
            return res.status(400).json({ error: 'Bạn đã đăng ký lớp học phần này rồi.' });
        }

        // --- BƯỚC 3: Kiểm tra xem đã đăng ký môn học này ở lớp khác chưa ---
        const checkSameSubject = await client.query(
            `SELECT * FROM dang_ky_hoc_phan WHERE ma_sv = $1 AND ma_mon = $2 AND trang_thai = 'THANH_CONG'`,
            [maSv, lhp.ma_mon]
        );
        if (checkSameSubject.rowCount > 0) {
            client.release();
            return res.status(400).json({
                error: `Bạn đã đăng ký môn này ở lớp khác (${checkSameSubject.rows[0].ma_lhp}). Vui lòng hủy lớp cũ trước khi đăng ký lớp mới.`
            });
        }

        // --- BƯỚC 4: Kiểm tra trùng lịch học ---
        const mySchedule = await client.query(`
            SELECT l.ma_lhp, l.ten_lhp, l.thu, l.tiet_bat_dau, l.tiet_ket_thuc
            FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON dk.ma_lhp = l.ma_lhp
            WHERE dk.ma_sv = $1 AND dk.trang_thai = 'THANH_CONG'
        `, [maSv]);

        for (const existing of mySchedule.rows) {
            if (existing.thu === lhp.thu) {
                // Kiểm tra 2 khoảng tiết có giao nhau không
                const isOverlap = (lhp.tiet_bat_dau <= existing.tiet_ket_thuc) && (lhp.tiet_ket_thuc >= existing.tiet_bat_dau);
                if (isOverlap) {
                    client.release();
                    return res.status(400).json({
                        error: `Trùng lịch học vào Thứ ${lhp.thu} (Tiết ${lhp.tiet_bat_dau}-${lhp.tiet_ket_thuc}) với lớp đã đăng ký: ${existing.ten_lhp} (${existing.ma_lhp}, Tiết ${existing.tiet_bat_dau}-${existing.tiet_ket_thuc}).`
                    });
                }
            }
        }

        // --- BƯỚC 5: Giao dịch phân tán an toàn (ACID Transaction) ---
        await client.query('BEGIN');

        // Khóa dòng lớp học phần để tránh Race Condition khi nhiều sinh viên đăng ký cùng lúc
        const lockRes = await client.query(
            `SELECT so_luong_hien_tai, so_luong_toi_da FROM lop_hoc_phan WHERE ma_lhp = $1 FOR UPDATE`,
            [ma_lhp]
        );
        const currentLhp = lockRes.rows[0];

        if (currentLhp.so_luong_hien_tai >= currentLhp.so_luong_toi_da) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({ error: 'Lớp học phần đã hết chỗ (sĩ số tối đa).' });
        }

        // Ghi nhận bản ghi đăng ký
        await client.query(`
            INSERT INTO dang_ky_hoc_phan (ma_sv, ma_lhp, ma_mon, trang_thai)
            VALUES ($1, $2, $3, 'THANH_CONG')
            ON CONFLICT (ma_sv, ma_lhp) 
            DO UPDATE SET trang_thai = 'THANH_CONG', ngay_dang_ky = CURRENT_TIMESTAMP;
        `, [maSv, ma_lhp, lhp.ma_mon]);

        // Tăng sĩ số lớp học phần
        await client.query(`
            UPDATE lop_hoc_phan
            SET so_luong_hien_tai = so_luong_hien_tai + 1
            WHERE ma_lhp = $1
        `, [ma_lhp]);

        await client.query('COMMIT');
        client.release();

        // --- BƯỚC 6: Bắn Event lên Apache Kafka ---
        const kafkaTopic = `node-${(lhp.ma_khoa || 'cntt').toLowerCase()}-events`;
        sendKafkaEvent(kafkaTopic, {
            event_type: 'COURSE_REGISTERED',
            ma_sv: maSv,
            ma_lhp: lhp.ma_lhp,
            ma_mon: lhp.ma_mon,
            ma_khoa: lhp.ma_khoa,
            timestamp: new Date().toISOString(),
        });

        return res.json({
            ok: true,
            message: `Đăng ký thành công lớp học phần ${lhp.ten_lhp} (${lhp.ma_lhp})!`,
            data: {
                ma_sv: maSv,
                ma_lhp: lhp.ma_lhp,
                ten_lhp: lhp.ten_lhp,
                thu: lhp.thu,
                tiet: `${lhp.tiet_bat_dau} - ${lhp.tiet_ket_thuc}`,
                phong_hoc: lhp.phong_hoc,
            }
        });

    } catch (err) {
        await client.query('ROLLBACK');
        client.release();
        console.error('[registerCourse]', err);
        return res.status(500).json({ error: 'Lỗi máy chủ khi đăng ký học phần: ' + err.message });
    }
}

/**
 * 5. Lấy danh sách các lớp học phần sinh viên đã đăng ký
 * GET /api/registration/my-classes?ma_sv=...
 */
async function getMyClasses(req, res) {
    const maSv = req.user?.ma_sv || req.query?.ma_sv;
    if (!maSv) {
        return res.status(400).json({ error: 'Thiếu mã sinh viên.' });
    }

    try {
        const pool = pools.shared;
        const result = await pool.query(`
            SELECT dk.id, dk.ma_sv, dk.ma_lhp, dk.ma_mon, dk.ngay_dang_ky, dk.trang_thai,
                   l.ten_lhp, l.giang_vien, l.thu, l.tiet_bat_dau, l.tiet_ket_thuc, l.phong_hoc,
                   l.ma_khoa,
                   d.so_tin_chi
            FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON dk.ma_lhp = l.ma_lhp
            LEFT JOIN danh_muc_mon_hoc d ON l.ma_mon = d.ma_mon
            WHERE dk.ma_sv = $1 AND dk.trang_thai = 'THANH_CONG'
            ORDER BY dk.ngay_dang_ky DESC
        `, [maSv]);

        res.json(result.rows);
    } catch (err) {
        console.error('[getMyClasses]', err);
        res.status(500).json({ error: 'Lỗi khi tải lịch học đã đăng ký.' });
    }
}

/**
 * 6. Hủy đăng ký một lớp học phần
 * POST /api/registration/cancel
 * Body: { ma_lhp: string, ma_sv?: string }
 */
async function cancelRegistration(req, res) {
    const maSv = req.user?.ma_sv || req.body?.ma_sv;
    const { ma_lhp } = req.body || {};

    if (!maSv || !ma_lhp) {
        return res.status(400).json({ error: 'Thiếu mã sinh viên hoặc mã lớp học phần.' });
    }

    const pool = pools.shared;
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const checkRes = await client.query(
            `SELECT * FROM dang_ky_hoc_phan WHERE ma_sv = $1 AND ma_lhp = $2 AND trang_thai = 'THANH_CONG'`,
            [maSv, ma_lhp]
        );

        if (checkRes.rowCount === 0) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(404).json({ error: 'Bạn chưa đăng ký lớp học phần này hoặc đã hủy trước đó.' });
        }

        // Cập nhật trạng thái thành DA_HUY
        await client.query(
            `UPDATE dang_ky_hoc_phan SET trang_thai = 'DA_HUY' WHERE ma_sv = $1 AND ma_lhp = $2`,
            [maSv, ma_lhp]
        );

        // Giảm sĩ số lớp học phần
        await client.query(
            `UPDATE lop_hoc_phan SET so_luong_hien_tai = GREATEST(so_luong_hien_tai - 1, 0) WHERE ma_lhp = $1`,
            [ma_lhp]
        );

        await client.query('COMMIT');
        client.release();

        // Bắn sự kiện Kafka
        sendKafkaEvent('registration-events', {
            event_type: 'COURSE_CANCELLED',
            ma_sv: maSv,
            ma_lhp: ma_lhp,
            timestamp: new Date().toISOString(),
        });

        res.json({ ok: true, message: `Hủy đăng ký lớp ${ma_lhp} thành công!` });
    } catch (err) {
        await client.query('ROLLBACK');
        client.release();
        console.error('[cancelRegistration]', err);
        res.status(500).json({ error: 'Lỗi khi hủy học phần: ' + err.message });
    }
}

module.exports = {
    getRegistrationPeriods,
    getCourses,
    getClasses,
    registerCourse,
    getMyClasses,
    cancelRegistration,
};
