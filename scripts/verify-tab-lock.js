// scripts/verify-tab-lock.js
// Kiểm chứng khóa phân tán dùng cho trường hợp 1 tài khoản mở 2 tab:
//   - Tab thứ hai không lấy được khóa khi tab đầu đang giữ.
//   - Nếu tab đầu nhả khóa trong thời gian chờ, tab thứ hai lấy được và chạy tiếp.
//
// Chỉ dùng Redis, không ghi DB.
//   node scripts/verify-tab-lock.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { initRedis, closeRedis, redisInfo } = require('../shared/redis');
const { acquireLock } = require('../shared/lock');

const PREFIX = `lock:verify:tab:${Date.now().toString(36)}`;
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
    await initRedis({ label: 'verify-tab-lock' });
    const key = `${PREFIX}:account:SV_TEST`;

    // 1) Tab 1 giữ khóa, tab 2 chờ 300ms -> phải thất bại.
    const tab1 = await acquireLock(key, { ttlMs: 5000, waitMs: 0 });
    if (!tab1 || tab1.degraded) {
        console.error('❌ Không kết nối được Redis:', redisInfo());
        process.exit(1);
    }

    const tab2 = await acquireLock(key, { ttlMs: 5000, waitMs: 300 });
    const blocked = tab2 === null;
    console.log(`1) Tab 2 lấy khóa khi tab 1 đang giữ: ${blocked ? 'bị chặn (OK)' : 'LẤY ĐƯỢC (FAIL)'}`);

    // 2) Tab 2 chờ; tab 1 nhả sau 200ms -> tab 2 phải lấy được và chạy tiếp.
    const waiting = acquireLock(key, { ttlMs: 5000, waitMs: 1500 });
    await sleep(200);
    await tab1.release();

    const tab2b = await waiting;
    const serialized = Boolean(tab2b) && !tab2b.degraded;
    console.log(`2) Tab 2 chờ rồi lấy được sau khi tab 1 nhả: ${serialized ? 'OK' : 'FAIL'}`);
    if (tab2b) await tab2b.release();

    await closeRedis();

    if (blocked && serialized) {
        console.log('\n✅ ĐẠT: khóa theo tài khoản hoạt động, 2 tab được tuần tự hóa.');
        process.exit(0);
    }
    console.error('\n❌ KHÔNG ĐẠT: kiểm tra Redis / shared/lock.js.');
    process.exit(1);
})().catch(async (err) => {
    console.error('❌ Lỗi:', err.message);
    await closeRedis().catch(() => {});
    process.exit(1);
});
