// registration-service/services/slotReconciler.js
// ------------------------------------------------------------------
// Đối soát bộ đếm slot trên Redis với cột si_so_con_lai của node DB.
//
// Chạy lúc khởi động và định kỳ (mặc định 60s). Mục đích:
//   - Khởi tạo bộ đếm cho các lớp đang mở.
//   - Sửa sai lệch do request lỗi giữa chừng, Redis restart, hủy slot...
//   - Dọn bộ đếm của lớp đã đóng.
//
// Lưu ý: mọi giá trị vẫn chỉ là "gợi ý tải"; DB mới là chốt chặn cuối.
// ------------------------------------------------------------------
const { pool, NODE_NAME } = require('../config/db');
const { initRedis, getRedis } = require('../../shared/redis');
const slots = require('../lib/slotCounter');

const INTERVAL_MS = Math.max(5000, Number(process.env.SLOT_RECONCILE_INTERVAL_MS || 60000));
// setAvailBatch() ghi đè bộ đếm Redis từ DB -> chỉ một instance được đối soát.
const ENABLED = String(process.env.BACKGROUND_JOBS_ENABLED || 'true').toLowerCase() !== 'false';

let timer = null;
let running = false;
let stopped = false;

async function reconcileOnce() {
    if (running || stopped) return;
    running = true;
    try {
        if (!getRedis()) {
            await initRedis({ label: `slot-reconciler/${NODE_NAME}` });
        }
        if (!getRedis()) return;

        const result = await pool.query(`
            SELECT ma_lop, si_so_con_lai
            FROM lop_hoc_phan
            WHERE trang_thai = 'MO'
        `);
        const written = await slots.setAvailBatch(result.rows);
        if (written > 0) {
            console.log(`[SlotReconciler/${NODE_NAME}] đối soát ${written} lớp`);
        }
    } catch (err) {
        console.error(`[SlotReconciler/${NODE_NAME}] lỗi:`, err.message);
    } finally {
        running = false;
    }
}

function startSlotReconciler() {
    if (!ENABLED) {
        console.warn(`[SlotReconciler/${NODE_NAME}] đang tắt (BACKGROUND_JOBS_ENABLED=false).`);
        return reconcileOnce;
    }
    stopped = false;
    // Chạy ngay sau khi process lên (không block listen).
    reconcileOnce();
    if (timer) clearInterval(timer);
    timer = setInterval(reconcileOnce, INTERVAL_MS);
    if (timer.unref) timer.unref();
    console.log(`[SlotReconciler/${NODE_NAME}] bật, chu kỳ ${INTERVAL_MS}ms`);
    return reconcileOnce;
}

function stopSlotReconciler() {
    stopped = true;
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}

module.exports = {
    startSlotReconciler,
    stopSlotReconciler,
    reconcileOnce,
};
