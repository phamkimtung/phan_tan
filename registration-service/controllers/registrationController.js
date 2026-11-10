// registration-service/controllers/registrationController.js
const crypto = require('crypto');
const { pool, NODE_NAME } = require('../config/db');
const slots = require('../lib/slotCounter');
const cache = require('../lib/classCache');
const { buildOutboxPayload } = require('../lib/outboxPayload');
const { holdTtlMinutes, expireStudentHoldsTx } = require('../lib/holdPolicy');
const {
    withStudentLock,
    withTransactionRetry,
    beginTransaction,
    lockStudentTx,
    isOverloadError,
    isRetryableConflict,
} = require('../lib/concurrency');

function overloadResponse(res) {
    return res.status(503).json({
        error: 'Hệ thống đang quá tải, vui lòng thử lại sau vài giây.',
        code: 'OVERLOADED',
    });
}

function fullResponse(res) {
    return res.status(409).json({
        error: 'Lớp đã hết chỗ.',
        code: 'CLASS_FULL',
    });
}

async function invalidateAfterWrite(maSv, maLop) {
    await cache.invalidate([
        cache.classesKey(NODE_NAME),
        cache.myClassesKey(NODE_NAME, maSv),
        maLop ? cache.classKey(NODE_NAME, maLop) : null,
    ]);
}

// Chỉ gọi SAU khi transaction đã COMMIT. `skipLops` dùng cho trường hợp vừa
// đăng ký lại đúng lớp vừa hết hạn: Redis holders chỉ lưu maSv (không lưu
// ma_gd), nên release lớp đó sẽ xóa nhầm vé mới vừa giữ.
async function invalidateAfterHoldsExpired(maSv, expiredHolds, skipLops = []) {
    if (!Array.isArray(expiredHolds) || expiredHolds.length === 0) return;
    const skip = new Set(skipLops.filter(Boolean));

    for (const row of expiredHolds) {
        if (skip.has(row.ma_lop)) continue;
        await slots.release(row.ma_lop, maSv).catch(() => {});
    }

    await cache.invalidate([
        cache.classesKey(NODE_NAME),
        cache.myClassesKey(NODE_NAME, maSv),
        ...expiredHolds
            .map(row => row.ma_lop)
            .filter(maLop => !skip.has(maLop))
            .map(maLop => cache.classKey(NODE_NAME, maLop)),
    ]);
}

// ============================================================
// 1. Lấy danh sách lớp đang mở (cho Aggregator gọi)
// GET /internal/classes
// ============================================================
async function getInternalClasses(req, res) {
    try {
        const data = await cache.getOrLoad(
            cache.classesKey(NODE_NAME),
            cache.DEFAULT_TTL_SEC,
            async () => {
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
                return result.rows;
            },
        );
        res.json({ node: NODE_NAME, data });
    } catch (err) {
        console.error('[getInternalClasses]', err);
        if (isOverloadError(err)) return overloadResponse(res);
        res.status(500).json({ error: `Lỗi DB Node ${NODE_NAME}: ${err.message}` });
    }
}

// ============================================================
// 1b. Lấy đúng 1 lớp (Gateway dùng để định tuyến, tránh tải cả danh sách)
// GET /internal/classes/:ma_lop
// ============================================================
async function getInternalClass(req, res) {
    const maLop = String(req.params.ma_lop || '').trim();
    if (!maLop) return res.status(400).json({ error: 'Thiếu mã lớp.' });

    try {
        const data = await cache.getOrLoad(
            cache.classKey(NODE_NAME, maLop),
            cache.DEFAULT_TTL_SEC,
            async () => {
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
                    WHERE l.ma_lop = $1
                `, [maLop]);
                return result.rows[0] || null;
            },
        );

        if (!data) return res.status(404).json({ error: 'Lớp không tồn tại.' });
        res.json({ node: NODE_NAME, data });
    } catch (err) {
        console.error('[getInternalClass]', err);
        if (isOverloadError(err)) return overloadResponse(res);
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
        const data = await cache.getOrLoad(
            cache.myClassesKey(NODE_NAME, maSv),
            cache.DEFAULT_TTL_SEC,
            async () => {
                const result = await pool.query(`
                    SELECT
                        dk.id,
                        dk.ma_gd,
                        dk.ma_lop,
                        dk.trang_thai,
                        dk.thoi_gian_dang_ky,
                        dk.han_giu_cho,
                        CASE
                            WHEN dk.trang_thai = 'PENDING' THEN GREATEST(
                                0,
                                FLOOR(EXTRACT(EPOCH FROM (
                                    COALESCE(
                                        dk.han_giu_cho,
                                        dk.thoi_gian_dang_ky + ($2::numeric * INTERVAL '1 minute')
                                    ) - CURRENT_TIMESTAMP
                                )))
                            )::int
                            ELSE NULL
                        END AS giay_con_lai,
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
                    WHERE dk.ma_sv = $1
                      AND (
                            dk.trang_thai = 'CONFIRMED'
                            OR (
                                dk.trang_thai = 'PENDING'
                                AND COALESCE(
                                        dk.han_giu_cho,
                                        dk.thoi_gian_dang_ky + ($2::numeric * INTERVAL '1 minute')
                                    ) > CURRENT_TIMESTAMP
                            )
                      )
                    ORDER BY dk.thoi_gian_dang_ky DESC
                `, [maSv, holdTtlMinutes()]);
                return result.rows;
            },
        );
        res.json({ node: NODE_NAME, data });
    } catch (err) {
        console.error('[getInternalMyClasses]', err);
        if (isOverloadError(err)) return overloadResponse(res);
        res.status(500).json({ error: err.message });
    }
}

// ============================================================
// 3. Giữ slot + ghi đăng ký + outbox (transaction)
// POST /internal/register  body: { ma_lop }
//
// Chống oversell 2 lớp:
//   (a) Redis: bộ đếm nguyên tử — chỉ đúng số slot được cấp "vé" vào DB.
//   (b) PostgreSQL: UPDATE ... WHERE si_so_con_lai > 0 trong transaction.
// Nếu Redis chết, (b) vẫn đảm bảo không bán quá slot.
// ============================================================
async function internalRegister(req, res) {
    const maSv = req.headers['x-user-ma-sv'] || req.body.ma_sv;
    const { ma_lop } = req.body;
    const maGd = crypto.randomUUID();

    if (!maSv || !ma_lop) {
        return res.status(400).json({ error: 'Thiếu mã SV hoặc mã lớp.' });
    }

    // Thử giữ vé Redis trước khi chạm Neon. Nếu bộ đếm chưa tồn tại,
    // script trả "unknown" và không thay đổi gì; lúc đó transaction DB
    // sẽ khởi tạo bộ đếm từ si_so_con_lai.
    //
    // "already" KHÔNG còn bị từ chối ngay: vé đó có thể là tàn dư của một
    // hold đã hết hạn. Transaction bên dưới sẽ dọn hold hết hạn trước, kiểm
    // tra trùng thật sự rồi mới quyết định giữ vé mới hay từ chối.
    let reservedInRedis = false;
    try {
        const gate = await slots.tryReserve(ma_lop, maSv, null);
        if (gate.decision === 'full') return fullResponse(res);
        reservedInRedis = gate.decision === 'reserved';
    } catch (err) {
        // Redis lỗi -> đi tiếp, DB là chốt chặn cuối.
        console.warn('[internalRegister] Redis gate lỗi:', err.message);
    }

    const ttlMinutes = holdTtlMinutes();

    let outcome;
    try {
        outcome = await withStudentLock(maSv, async () => {
            // Vé Redis được giữ xuyên suốt các lần retry deadlock. Chỉ hoàn vé
            // khi transaction thất bại hẳn hoặc bị từ chối nghiệp vụ.
            let held = reservedInRedis;
            const releaseHeld = async () => {
                if (!held) return;
                held = false;
                await slots.release(ma_lop, maSv).catch(() => {});
            };

            try {
                return await withTransactionRetry(async (attempt) => {
                    const client = await pool.connect();
                    try {
                        await beginTransaction(client);

                        // Serialize mọi thao tác cùng một sinh viên ở tầng DB.
                        await lockStudentTx(client, maSv);

                        // Dọn hold quá hạn của chính SV TRƯỚC khi kiểm tra trùng.
                        // Nếu không, unique index (PENDING/CONFIRMED) sẽ chặn SV
                        // đăng ký lại đúng lớp vừa hết hạn giữ chỗ.
                        // Chỉ commit danh sách này khi transaction thành công.
                        const expiredHolds = await expireStudentHoldsTx(client, maSv);

                        const infoRes = await client.query(`
                            SELECT ma_mon, ma_khoa, hoc_ky, nam_hoc, trang_thai,
                                   si_so_toi_da, si_so_da_dang_ky, si_so_con_lai
                            FROM lop_hoc_phan WHERE ma_lop = $1
                        `, [ma_lop]);
                        if (infoRes.rowCount === 0) {
                            await client.query('ROLLBACK');
                            await releaseHeld();
                            return { status: 404, body: { error: 'Lớp không tồn tại.' } };
                        }
                        const info = infoRes.rows[0];
                        if (info.trang_thai !== 'MO') {
                            await client.query('ROLLBACK');
                            await releaseHeld();
                            return { status: 400, body: { error: 'Lớp đã đóng.' } };
                        }

                        // Check đăng ký trùng lớp này (hold quá hạn đã bị dọn ở trên)
                        const dup = await client.query(`
                            SELECT 1 FROM dang_ky_hoc_phan
                            WHERE ma_sv = $1 AND ma_lop = $2
                              AND trang_thai IN ('PENDING','CONFIRMED')
                        `, [maSv, ma_lop]);
                        if (dup.rowCount > 0) {
                            await client.query('ROLLBACK');
                            await releaseHeld();
                            return { status: 409, body: { error: 'Bạn đã đăng ký lớp này rồi.' } };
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
                            await releaseHeld();
                            return {
                                status: 409,
                                body: {
                                    error: `Bạn đã đăng ký môn ${info.ma_mon} ở lớp ${dupMon.rows[0].ma_lop}. Hãy hủy lớp cũ trước.`,
                                },
                            };
                        }

                        // Chưa giữ vé (Redis chưa có bộ đếm / vừa lỗi / vé cũ)
                        // -> thử giữ với sĩ số DB. Chỉ làm bước này SAU khi đã
                        // chắc chắn không còn đăng ký hiệu lực, để không hoàn
                        // nhầm vé của một hold đang còn hiệu lực.
                        if (!held) {
                            let gate = await slots.tryReserve(ma_lop, maSv, info.si_so_con_lai);
                            if (gate.decision === 'full') {
                                await client.query('ROLLBACK');
                                return { status: 409, body: { error: 'Lớp đã hết chỗ.', code: 'CLASS_FULL' } };
                            }
                            if (gate.decision === 'already') {
                                // DB không còn đăng ký hiệu lực => vé Redis là tàn dư.
                                await slots.release(ma_lop, maSv).catch(() => {});
                                gate = await slots.tryReserve(ma_lop, maSv, info.si_so_con_lai);
                                if (gate.decision === 'full') {
                                    await client.query('ROLLBACK');
                                    return { status: 409, body: { error: 'Lớp đã hết chỗ.', code: 'CLASS_FULL' } };
                                }
                            }
                            // 'unknown' (Redis lỗi) -> vẫn đi tiếp, DB là chốt chặn cuối.
                            held = gate.decision === 'reserved';
                        }

                        // Reserve slot — atomic, điều kiện kép để không bao giờ vượt sĩ số.
                        // Đây là phép `col = col + 1` (không phải đọc lên rồi ghi đè),
                        // nên hai transaction đồng thời không thể làm mất cập nhật của nhau.
                        const reserve = await client.query(`
                            UPDATE lop_hoc_phan
                            SET si_so_da_dang_ky = si_so_da_dang_ky + 1,
                                si_so_con_lai    = si_so_con_lai    - 1,
                                version          = version + 1,
                                updated_at       = CURRENT_TIMESTAMP
                            WHERE ma_lop = $1
                              AND trang_thai = 'MO'
                              AND si_so_con_lai > 0
                              AND si_so_da_dang_ky < si_so_toi_da
                            RETURNING ma_lop
                        `, [ma_lop]);
                        if (reserve.rowCount === 0) {
                            await client.query('ROLLBACK');
                            await releaseHeld();
                            return { status: 409, body: { error: 'Lớp đã hết chỗ hoặc đã đóng.', code: 'CLASS_FULL' } };
                        }

                        // Ghi slot đang giữ kèm hạn xác nhận. Hết hạn -> job nền
                        // hoặc chính transaction đăng ký sau đó sẽ hủy và hoàn slot.
                        const inserted = await client.query(`
                            INSERT INTO dang_ky_hoc_phan
                                (ma_gd, ma_sv, ma_lop, hoc_ky, nam_hoc, trang_thai, han_giu_cho)
                            VALUES (
                                $1, $2, $3, $4, $5, 'PENDING',
                                CURRENT_TIMESTAMP + ($6::numeric * INTERVAL '1 minute')
                            )
                            RETURNING thoi_gian_dang_ky, han_giu_cho
                        `, [maGd, maSv, ma_lop, info.hoc_ky, info.nam_hoc, ttlMinutes]);
                        const holdExpiry = inserted.rows[0]?.han_giu_cho || null;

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
                            han_giu_cho: holdExpiry,
                        }))]);

                        await client.query('COMMIT');

                        return {
                            status: 200,
                            body: {
                                ok: true,
                                ma_gd: maGd,
                                trang_thai: 'PENDING',
                                han_giu_cho: holdExpiry,
                                het_han_sau_phut: ttlMinutes,
                                message: `Đã giữ chỗ lớp ${ma_lop} tại khoa ${NODE_NAME}. `
                                    + `Vui lòng xác nhận trong ${ttlMinutes} phút; quá hạn giữ chỗ sẽ tự động hủy.`,
                            },
                            // Chỉ có giá trị khi transaction đã COMMIT. Caller dùng
                            // để hoàn Redis/cache sau khi commit.
                            expiredHolds,
                            redisHoldLops: held ? [ma_lop] : [],
                        };
                    } catch (err) {
                        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
                        console.error(`[internalRegister] attempt ${attempt}:`, err);

                        // Deadlock / serialization / lock timeout: giữ nguyên vé Redis
                        // và để withTransactionRetry chạy lại toàn bộ transaction.
                        if (isRetryableConflict(err)) throw err;

                        await releaseHeld();
                        if (err && err.code === '23505') {
                            return { status: 409, body: { error: 'Bạn đã đăng ký lớp này rồi.' } };
                        }
                        if (isOverloadError(err)) {
                            return {
                                status: 503,
                                body: {
                                    error: 'Lớp đang có quá nhiều người đăng ký cùng lúc, vui lòng thử lại.',
                                    code: 'OVERLOADED',
                                },
                            };
                        }
                        return { status: 500, body: { error: 'Lỗi giao dịch: ' + err.message } };
                    } finally {
                        client.release();
                    }
                });
            } catch (err) {
                // Hết số lần retry hoặc lỗi không thể thử lại.
                await releaseHeld();
                throw err;
            }
        });
    } catch (err) {
        console.error('[internalRegister] lỗi ngoài transaction:', err);
        await slots.release(ma_lop, maSv).catch(() => {});
        if (isOverloadError(err)) return overloadResponse(res);
        return res.status(503).json({
            error: 'Không thể xử lý đăng ký lúc này, vui lòng thử lại.',
            code: 'SERVICE_BUSY',
        });
    }

    if (outcome && outcome.busy) {
        // Đã giữ vé Redis nhưng bị chặn bởi thao tác khác của cùng SV -> trả vé.
        if (reservedInRedis) await slots.release(ma_lop, maSv).catch(() => {});
        res.set('Retry-After', '1');
        return res.status(429).json({
            error: 'Yêu cầu trước của bạn đang được xử lý, vui lòng thử lại sau 1 giây.',
            code: 'BUSY',
        });
    }

    if (outcome && outcome.status === 200) {
        await invalidateAfterWrite(maSv, ma_lop);
        // Hoàn Redis cho các hold vừa hết hạn (đã commit). Bỏ qua lớp vừa
        // đăng ký lại để không xóa nhầm vé Redis mới.
        await invalidateAfterHoldsExpired(maSv, outcome.expiredHolds, outcome.redisHoldLops);
    }
    return res.status(outcome.status).json(outcome.body);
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

    const ttlMinutes = holdTtlMinutes();

    let outcome;
    try {
        outcome = await withStudentLock(maSv, async () => {
            return withTransactionRetry(async (attempt) => {
                const client = await pool.connect();
                try {
                    await beginTransaction(client);
                    await lockStudentTx(client, maSv);

                    // Dọn hold quá hạn TRƯỚC khi xác nhận. Hold đã hết hạn
                    // không bao giờ được "hồi sinh" thành CONFIRMED.
                    const expiredHolds = await expireStudentHoldsTx(client, maSv);

                    // ORDER BY ma_lop: mọi transaction khóa nhiều dòng theo CÙNG
                    // một thứ tự, nên không thể tạo chu trình chờ nhau (deadlock).
                    const registrations = await client.query(`
                        SELECT dk.ma_gd, dk.ma_lop, dk.trang_thai, dk.hoc_ky, dk.nam_hoc,
                               dk.thoi_gian_dang_ky, dk.han_giu_cho, l.ma_mon, l.ma_khoa
                        FROM dang_ky_hoc_phan dk
                        JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
                        WHERE dk.ma_sv = $1 AND dk.ma_lop = ANY($2::varchar[])
                          AND dk.trang_thai IN ('PENDING','CONFIRMED')
                        ORDER BY dk.ma_lop
                        FOR UPDATE OF dk
                    `, [maSv, maLops]);

                    const activeByLop = new Map(registrations.rows.map(row => [row.ma_lop, row]));
                    const missing = maLops.filter(maLop => !activeByLop.has(maLop));

                    let confirmedCount = 0;
                    const confirmedLops = [];
                    const expiredNow = [];

                    for (const row of registrations.rows) {
                        // Đã CONFIRMED trước đó: vẫn tính là lớp hợp lệ để
                        // Gateway không đồng bộ thiếu.
                        if (row.trang_thai === 'CONFIRMED') {
                            confirmedLops.push(row.ma_lop);
                            continue;
                        }

                        // Compare-and-set: chỉ chuyển PENDING -> CONFIRMED khi
                        // vẫn còn hạn. Nếu transaction khác đã hủy/xác nhận
                        // trước, rowCount = 0 và ta bỏ qua thay vì ghi đè.
                        const updated = await client.query(`
                            UPDATE dang_ky_hoc_phan
                            SET trang_thai = 'CONFIRMED', han_giu_cho = NULL
                            WHERE ma_gd = $1
                              AND trang_thai = 'PENDING'
                              AND COALESCE(
                                    han_giu_cho,
                                    thoi_gian_dang_ky + ($2::numeric * INTERVAL '1 minute')
                                  ) > CURRENT_TIMESTAMP
                            RETURNING version
                        `, [row.ma_gd, ttlMinutes]);
                        if (updated.rowCount === 0) {
                            expiredNow.push(row.ma_lop);
                            continue;
                        }
                        confirmedCount += 1;
                        confirmedLops.push(row.ma_lop);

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

                    const expiredLops = [...new Set([...missing, ...expiredNow])];

                    // Không còn lớp nào xác nhận được: trả lỗi rõ ràng để
                    // Gateway không đồng bộ CONFIRMED cho hold đã hết hạn.
                    if (confirmedLops.length === 0) {
                        return {
                            status: 409,
                            body: {
                                error: 'Các lớp đang giữ chỗ đã hết hạn hoặc không còn hiệu lực. Vui lòng đăng ký lại.',
                                code: 'HOLD_EXPIRED',
                                ma_lop_het_han: expiredLops,
                            },
                            expiredHolds,
                        };
                    }

                    return {
                        status: 200,
                        body: {
                            ok: true,
                            trang_thai: 'CONFIRMED',
                            ma_lop: confirmedLops,
                            ma_lop_het_han: expiredLops,
                            message: `Đã xác nhận ${confirmedCount} lớp tại khoa ${NODE_NAME}.`
                                + (expiredLops.length > 0
                                    ? ` ${expiredLops.length} lớp đã hết hạn giữ chỗ và bị hủy.`
                                    : ''),
                        },
                        expiredHolds,
                    };
                } catch (err) {
                    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
                    console.error(`[internalConfirmBatch] attempt ${attempt}:`, err);

                    // Deadlock/serialization: chạy lại transaction từ đầu.
                    if (isRetryableConflict(err)) throw err;

                    if (isOverloadError(err)) {
                        return {
                            status: 503,
                            body: {
                                error: 'Hệ thống đang quá tải, vui lòng thử lại.',
                                code: 'OVERLOADED',
                            },
                        };
                    }
                    return { status: 500, body: { error: 'Lỗi xác nhận đăng ký: ' + err.message } };
                } finally {
                    client.release();
                }
            });
        });
    } catch (err) {
        console.error('[internalConfirmBatch] lỗi ngoài transaction:', err);
        if (isOverloadError(err)) return overloadResponse(res);
        return res.status(503).json({
            error: 'Không thể xác nhận đăng ký lúc này, vui lòng thử lại.',
            code: 'SERVICE_BUSY',
        });
    }

    if (outcome && outcome.busy) {
        res.set('Retry-After', '1');
        return res.status(429).json({
            error: 'Yêu cầu trước của bạn đang được xử lý, vui lòng thử lại sau 1 giây.',
            code: 'BUSY',
        });
    }

    if (outcome && outcome.status === 200) {
        await cache.invalidate(cache.myClassesKey(NODE_NAME, maSv));
    }
    // Hold hết hạn đã được hủy và COMMIT (kể cả khi trả 409 vì không còn
    // lớp nào xác nhận được) -> hoàn Redis + xóa cache.
    if (outcome && Array.isArray(outcome.expiredHolds) && outcome.expiredHolds.length > 0) {
        await invalidateAfterHoldsExpired(maSv, outcome.expiredHolds);
    }
    return res.status(outcome.status).json(outcome.body);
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

    let outcome;
    try {
        outcome = await withStudentLock(maSv, async () => {
            return withTransactionRetry(async (attempt) => {
                const client = await pool.connect();
                try {
                    await beginTransaction(client);
                    await lockStudentTx(client, maSv);

                    // THỨ TỰ KHÓA CỐ ĐỊNH: lớp học phần -> đăng ký -> outbox.
                    // Register cũng khóa lớp trước rồi mới ghi đăng ký, nên hai
                    // luồng không bao giờ giữ khóa theo chiều ngược nhau.
                    const classRes = await client.query(`
                        SELECT ma_mon, ma_khoa
                        FROM lop_hoc_phan
                        WHERE ma_lop = $1
                        FOR UPDATE
                    `, [ma_lop]);
                    if (classRes.rowCount === 0) {
                        await client.query('ROLLBACK');
                        return { status: 404, body: { error: 'Lớp không tồn tại.' } };
                    }
                    const classInfo = classRes.rows[0];

                    // Compare-and-set trên trạng thái: chỉ hủy khi còn hiệu lực.
                    // Gửi lặp hoặc bị transaction khác hủy trước -> rowCount = 0.
                    const cancelRes = await client.query(`
                        UPDATE dang_ky_hoc_phan
                        SET trang_thai    = 'CANCELLED',
                            thoi_gian_huy = CURRENT_TIMESTAMP,
                            han_giu_cho   = NULL
                        WHERE ma_sv = $1 AND ma_lop = $2
                          AND trang_thai IN ('PENDING','CONFIRMED')
                        RETURNING ma_gd, ma_lop, hoc_ky, nam_hoc,
                                  thoi_gian_dang_ky, thoi_gian_huy, version
                    `, [maSv, ma_lop]);

                    if (cancelRes.rowCount === 0) {
                        await client.query('ROLLBACK');
                        return { status: 404, body: { error: 'Không có đăng ký còn hiệu lực để hủy.' } };
                    }

                    const registration = cancelRes.rows[0];
                    const maGd = registration.ma_gd;

                    // Hoàn slot bằng phép trừ tương đối (atomic).
                    // Trigger `trg_lop_a_derive_slots` sẽ tự tính lại
                    // si_so_con_lai = si_so_toi_da - si_so_da_dang_ky.
                    await client.query(`
                        UPDATE lop_hoc_phan
                        SET si_so_da_dang_ky = si_so_da_dang_ky - 1,
                            si_so_con_lai    = si_so_con_lai    + 1,
                            version          = version + 1,
                            updated_at       = CURRENT_TIMESTAMP
                        WHERE ma_lop = $1
                          AND si_so_da_dang_ky > 0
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
                        ma_mon: classInfo.ma_mon,
                        ma_khoa: classInfo.ma_khoa,
                        hoc_ky: registration.hoc_ky,
                        nam_hoc: registration.nam_hoc,
                        trang_thai: 'CANCELLED',
                        thoi_gian_dang_ky: registration.thoi_gian_dang_ky,
                        thoi_gian_huy: registration.thoi_gian_huy,
                    }))]);

                    await client.query('COMMIT');

                    return {
                        status: 200,
                        body: { ok: true, message: `Hủy đăng ký lớp ${ma_lop} thành công.` },
                    };
                } catch (err) {
                    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
                    console.error(`[internalCancel] attempt ${attempt}:`, err);

                    if (isRetryableConflict(err)) throw err;

                    if (isOverloadError(err)) {
                        return {
                            status: 503,
                            body: {
                                error: 'Hệ thống đang quá tải, vui lòng thử lại.',
                                code: 'OVERLOADED',
                            },
                        };
                    }
                    return { status: 500, body: { error: err.message } };
                } finally {
                    client.release();
                }
            });
        });
    } catch (err) {
        console.error('[internalCancel] lỗi ngoài transaction:', err);
        if (isOverloadError(err)) return overloadResponse(res);
        return res.status(503).json({
            error: 'Không thể hủy đăng ký lúc này, vui lòng thử lại.',
            code: 'SERVICE_BUSY',
        });
    }

    if (outcome && outcome.busy) {
        res.set('Retry-After', '1');
        return res.status(429).json({
            error: 'Yêu cầu trước của bạn đang được xử lý, vui lòng thử lại sau 1 giây.',
            code: 'BUSY',
        });
    }

    if (outcome && outcome.status === 200) {
        await slots.release(ma_lop, maSv);
        await invalidateAfterWrite(maSv, ma_lop);
    }
    return res.status(outcome.status).json(outcome.body);
}

module.exports = {
    getInternalClasses,
    getInternalClass,
    getInternalMyClasses,
    internalRegister,
    internalConfirmBatch,
    internalCancel,
};
