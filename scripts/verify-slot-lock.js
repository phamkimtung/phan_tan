// scripts/verify-slot-lock.js
// Kiểm chứng nhanh bộ đếm slot Redis: 50 sinh viên tranh 3 slot,
// kỳ vọng đúng 3 người giữ được chỗ. Không ghi gì vào DB.
//
//   node scripts/verify-slot-lock.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { initRedis, getRedis, closeRedis, redisInfo } = require('../shared/redis');
const slots = require('../registration-service/lib/slotCounter');

const MA_LOP = `__VERIFY_SLOT_${Date.now()}__`;
const SO_SLOT = 3;
const SO_SINH_VIEN = 50;

(async () => {
    await initRedis({ label: 'verify-slot-lock' });
    const client = getRedis();
    if (!client) {
        console.error('❌ Không kết nối được Redis:', redisInfo());
        process.exit(1);
    }

    await client.del(slots.availKey(MA_LOP), slots.holdersKey(MA_LOP));
    await slots.setAvailBatch([{ ma_lop: MA_LOP, si_so_con_lai: SO_SLOT }]);

    const startedAt = Date.now();
    const results = await Promise.all(
        Array.from({ length: SO_SINH_VIEN }, (_, i) => slots.tryReserve(MA_LOP, `SV_${i}`, null))
    );
    const elapsed = Date.now() - startedAt;

    const winners = results
        .map((result, i) => (result.decision === 'reserved' ? `SV_${i}` : null))
        .filter(Boolean);
    const full = results.filter(result => result.decision === 'full').length;
    const unknown = results.filter(result => result.decision === 'unknown').length;
    const conLai = Number(await client.get(slots.availKey(MA_LOP)));

    console.log(`- Số slot: ${SO_SLOT}`);
    console.log(`- Số request đồng thời: ${SO_SINH_VIEN}`);
    console.log(`- Người giữ được chỗ: ${winners.length} (${winners.join(', ')})`);
    console.log(`- Bị từ chối vì hết chỗ: ${full}`);
    console.log(`- Không xác định (Redis lỗi): ${unknown}`);
    console.log(`- Slot còn lại trên Redis: ${conLai}`);
    console.log(`- Thời gian: ${elapsed}ms`);

    // Hoàn 1 slot và kiểm tra cộng lại đúng 1 lần.
    const release = winners.length > 0 ? await slots.release(MA_LOP, winners[0]) : { released: false };
    const sauKhiHoan = Number(await client.get(slots.availKey(MA_LOP)));

    await client.del(slots.availKey(MA_LOP), slots.holdersKey(MA_LOP));
    await closeRedis();

    const ok = winners.length === SO_SLOT
        && full === SO_SINH_VIEN - SO_SLOT
        && conLai === 0
        && release.released === true
        && sauKhiHoan === 1;

    if (ok) {
        console.log('\n✅ ĐẠT: không bán quá slot, hoàn slot đúng 1 lần.');
        process.exit(0);
    }

    console.error('\n❌ KHÔNG ĐẠT: kiểm tra lại cấu hình Redis.');
    process.exit(1);
})().catch((err) => {
    console.error('❌ Lỗi:', err.message);
    process.exit(1);
});
