// registration-service/services/holdExpiry.js
// ------------------------------------------------------------------
// Job nền tự động hủy giữ chỗ PENDING quá hạn (mặc định 5 phút).
//
// - Mỗi vòng chỉ lấy một batch nhỏ để không tạo transaction dài / quét cả bảng.
// - Mỗi sinh viên được xử lý trong transaction riêng, khóa advisory theo SV
//   để không chạy song song với đăng ký/xác nhận/hủy của cùng người.
// - Chỉ hoàn slot Redis SAU khi transaction COMMIT.
// - Lỗi của một bản ghi không làm dừng cả vòng quét; job luôn tự lên lịch lại
//   trong finally, kể cả khi DB/Redis lỗi.
// ------------------------------------------------------------------
const { pool, NODE_NAME } = require('../config/db');
const {
    withStudentLock,
    withTransactionRetry,
    beginTransaction,
    lockStudentTx,
} = require('../lib/concurrency');
const { holdTtlMinutes, expireStudentHoldsTx } = require('../lib/holdPolicy');
const slots = require('../lib/slotCounter');
const cache = require('../lib/classCache');

const SWEEP_INTERVAL_MS = Math.max(1000, Number(process.env.HOLD_EXPIRY_SWEEP_INTERVAL_MS || 15000));
const BATCH_SIZE = Math.max(1, Number(process.env.HOLD_EXPIRY_BATCH_SIZE || 100));
// BACKGROUND_JOBS_ENABLED là công tắc master: chỉ 1 instance trong cụm được
// phép chạy job nền. HOLD_EXPIRY_ENABLED vẫn giữ riêng để tắt từng job.
const MASTER_ENABLED = String(process.env.BACKGROUND_JOBS_ENABLED || 'true').toLowerCase() !== 'false';
const ENABLED = MASTER_ENABLED
    && String(process.env.HOLD_EXPIRY_ENABLED || 'true').toLowerCase() !== 'false';

let timer = null;
let running = false;
let stopped = false;

async function findExpiredCandidates() {
    // Không khóa ở đây: mỗi bản ghi sẽ được CAS lại trong transaction.
    // ORDER BY hạn giữ chỗ để ưu tiên hold lâu nhất.
    const { rows } = await pool.query(`
        SELECT ma_gd, ma_sv, ma_lop
        FROM dang_ky_hoc_phan
        WHERE trang_thai = 'PENDING'
          AND COALESCE(
                han_giu_cho,
                thoi_gian_dang_ky + ($1::numeric * INTERVAL '1 minute')
              ) <= CURRENT_TIMESTAMP
        ORDER BY COALESCE(
                han_giu_cho,
                thoi_gian_dang_ky + ($1::numeric * INTERVAL '1 minute')
              ), ma_gd
        LIMIT $2
    `, [holdTtlMinutes(), BATCH_SIZE]);
    return rows;
}

/**
 * Hủy các hold quá hạn của đúng một sinh viên.
 * @returns {Promise<Array<object>>} danh sách hold đã hủy (đã commit)
 */
async function expireStudent(maSv) {
    const outcome = await withStudentLock(maSv, async () => {
        return withTransactionRetry(async (attempt) => {
            const client = await pool.connect();
            try {
                await beginTransaction(client);
                await lockStudentTx(client, maSv);

                // Hàm này hủy TẤT CẢ hold quá hạn của SV trong cùng transaction.
                // Nhờ vậy chỉ cần xử lý một lần dù batch có nhiều dòng cùng SV.
                const expired = await expireStudentHoldsTx(client, maSv);

                await client.query('COMMIT');
                return { expired };
            } catch (err) {
                try { await client.query('ROLLBACK'); } catch { /* ignore */ }
                console.error(`[HoldExpiry/${NODE_NAME}] attempt ${attempt} cho SV ${maSv}:`, err.message);
                // Deadlock/serialization/lock_timeout: withTransactionRetry sẽ chạy lại.
                // Lỗi khác: ném ra để vòng quét ghi log và thử lại ở vòng sau.
                throw err;
            } finally {
                client.release();
            }
        });
    });

    if (!outcome || outcome.busy) return [];

    const expired = Array.isArray(outcome.expired) ? outcome.expired : [];
    for (const row of expired) {
        // Redis chỉ là bộ đếm tăng tốc; lỗi Redis không ảnh hưởng DB.
        await slots.release(row.ma_lop, maSv).catch(() => {});
    }
    if (expired.length > 0) {
        await cache.invalidate([
            cache.myClassesKey(NODE_NAME, maSv),
            ...expired.map(row => cache.classKey(NODE_NAME, row.ma_lop)),
        ]);
    }
    return expired;
}

async function sweepOnce() {
    if (stopped || running || !pool) return;
    running = true;
    try {
        const candidates = await findExpiredCandidates();
        if (candidates.length === 0) return;

        // Mỗi SV chỉ cần xử lý một lần; tránh gọi lặp khi batch có nhiều lớp.
        const handledStudents = new Set();
        let expiredCount = 0;
        let errorCount = 0;

        for (const candidate of candidates) {
            if (stopped) break;
            if (handledStudents.has(candidate.ma_sv)) continue;
            handledStudents.add(candidate.ma_sv);

            try {
                const expired = await expireStudent(candidate.ma_sv);
                expiredCount += expired.length;
            } catch (err) {
                errorCount += 1;
                console.error(`[HoldExpiry/${NODE_NAME}] không hủy được hold của SV ${candidate.ma_sv}:`, err.message);
            }
        }

        if (expiredCount > 0 || errorCount > 0) {
            console.log(
                `[HoldExpiry/${NODE_NAME}] hủy ${expiredCount} giữ chỗ quá hạn`
                + (errorCount > 0 ? `, ${errorCount} lỗi sẽ thử lại vòng sau` : ''),
            );
        }
    } catch (err) {
        // Lỗi DB/khởi tạo: không làm chết process, vòng sau thử lại.
        console.error(`[HoldExpiry/${NODE_NAME}] lỗi quét:`, err.message);
    } finally {
        running = false;
    }
}

function scheduleNext() {
    if (stopped) return;
    timer = setTimeout(() => {
        sweepOnce()
            .catch(err => {
                console.error(`[HoldExpiry/${NODE_NAME}] lỗi không mong đợi:`, err);
            })
            .finally(() => scheduleNext());
    }, SWEEP_INTERVAL_MS);
    if (typeof timer.unref === 'function') timer.unref();
}

function startHoldExpiry() {
    stopped = false;
    if (!ENABLED) {
        console.warn(`[HoldExpiry/${NODE_NAME}] đang tắt (HOLD_EXPIRY_ENABLED=false).`);
        return;
    }
    if (!pool) {
        console.warn(`[HoldExpiry/${NODE_NAME}] chưa có Node DB, bỏ qua job hủy hold.`);
        return;
    }

    console.log(
        `[HoldExpiry/${NODE_NAME}] bật: TTL ${holdTtlMinutes()} phút,`
        + ` quét mỗi ${SWEEP_INTERVAL_MS}ms, batch ${BATCH_SIZE}.`,
    );

    // Chạy ngay một vòng (không block listen), sau đó tự lên lịch.
    sweepOnce()
        .catch(err => console.error(`[HoldExpiry/${NODE_NAME}] vòng đầu lỗi:`, err))
        .finally(() => scheduleNext());
}

async function stopHoldExpiry() {
    stopped = true;
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    // Chờ vòng đang chạy kết thúc tối đa ~5s để không đóng pool giữa chừng.
    for (let i = 0; i < 50 && running; i += 1) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

module.exports = {
    startHoldExpiry,
    stopHoldExpiry,
    sweepOnce,
    expireStudent,
    findExpiredCandidates,
    SWEEP_INTERVAL_MS,
    BATCH_SIZE,
    ENABLED,
};
