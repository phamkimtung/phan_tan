// scripts/audit-prerequisites.js
// ------------------------------------------------------------------
// Audit điều kiện tiên quyết (chỉ đọc, không sửa dữ liệu):
//   1. Bảng dieu_kien_tien_quyet / ket_qua_hoc_tap có tồn tại & có dữ liệu?
//   2. Các môn có điều kiện tiên quyết có lớp đang mở không?
//   3. Với từng sinh viên demo, thử checkPrerequisites cho lớp cần điều kiện
//      để biết ai đủ / chưa đủ (dùng đúng logic của Evaluate Service).
//
//   node scripts/audit-prerequisites.js
// ------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

// Tìm pg trong node_modules của từng service (root không cài pg).
for (const candidate of [
    path.join(__dirname, '../auth-service/node_modules'),
    path.join(__dirname, '../evaluate-service/node_modules'),
    path.join(__dirname, '../node_modules'),
]) {
    if (fs.existsSync(candidate)) module.paths.push(candidate);
}

const { Client } = require('pg');
const { checkPrerequisites } = require('../evaluate-service/services/prerequisiteService');

const NODES = {
    CNTT: process.env.NODE_CNTT_URL,
    KT: process.env.NODE_KT_URL,
    CK: process.env.NODE_CK_URL,
};

async function withClient(url, fn) {
    const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
    await client.connect();
    try {
        return await fn(client);
    } finally {
        await client.end().catch(() => {});
    }
}

async function main() {
    if (!process.env.SHARED_DB_URL) {
        throw new Error('Thiếu SHARED_DB_URL trong .env');
    }

    const shared = await withClient(process.env.SHARED_DB_URL, async client => {
        const requirements = await client.query(`
            SELECT dk.ma_mon, dk.ma_mon_tien_quyet, dk.loai, dk.diem_toi_thieu,
                   mon.ten_mon AS ten_mon, tq.ten_mon AS ten_mon_tien_quyet
            FROM dieu_kien_tien_quyet dk
            LEFT JOIN danh_muc_mon_hoc mon ON mon.ma_mon = dk.ma_mon
            LEFT JOIN danh_muc_mon_hoc tq ON tq.ma_mon = dk.ma_mon_tien_quyet
            ORDER BY dk.ma_mon, dk.ma_mon_tien_quyet
        `);
        const results = await client.query(`
            SELECT ma_sv, ma_mon, ma_lop, diem_so, trang_thai
            FROM ket_qua_hoc_tap
            ORDER BY ma_sv, ma_mon
        `);
        return { requirements: requirements.rows, results: results.rows };
    });

    console.log('🔎 Audit điều kiện tiên quyết (chỉ đọc)\n');
    console.log(`1) Số điều kiện tiên quyết: ${shared.requirements.length}`);
    for (const row of shared.requirements) {
        const label = row.ten_mon || row.ma_mon;
        const prereq = row.ten_mon_tien_quyet || row.ma_mon_tien_quyet;
        console.log(`   - ${row.ma_mon} (${label}) ← ${row.ma_mon_tien_quyet} (${prereq})`
            + ` [${row.loai}, >= ${row.diem_toi_thieu}]`);
    }
    if (shared.requirements.length === 0) {
        console.log('   ⚠️  Chưa có điều kiện tiên quyết nào. Chạy `npm run seed` hoặc nạp dữ liệu mẫu.');
    }

    console.log(`\n2) Số kết quả học tập đã ghi: ${shared.results.length}`);
    for (const row of shared.results) {
        console.log(`   - ${row.ma_sv} · ${row.ma_mon} · ${row.ma_lop}: `
            + `${row.diem_so ?? '—'} (${row.trang_thai})`);
    }

    const requiredSubjects = [...new Set(shared.requirements.map(row => row.ma_mon))];
    console.log('\n3) Lớp đang mở thuộc môn cần điều kiện tiên quyết:');

    const openClasses = [];
    for (const [node, url] of Object.entries(NODES)) {
        if (!url) {
            console.log(`   - ${node}: chưa cấu hình URL`);
            continue;
        }
        const rows = await withClient(url, async client => {
            if (requiredSubjects.length === 0) return [];
            const result = await client.query(`
                SELECT ma_lop, ma_mon, hoc_ky, nam_hoc, trang_thai
                FROM lop_hoc_phan
                WHERE ma_mon = ANY($1::varchar[])
                ORDER BY ma_lop
            `, [requiredSubjects]);
            return result.rows;
        });
        openClasses.push(...rows.map(row => ({ ...row, node })));
        if (rows.length === 0) console.log(`   - ${node}: (không có lớp nào)`);
        for (const row of rows) {
            console.log(`   - ${node} · ${row.ma_lop} · ${row.ma_mon} · ${row.hoc_ky} ${row.nam_hoc} · ${row.trang_thai}`);
        }
    }

    if (openClasses.length === 0) {
        console.log('   ⚠️  Không có lớp nào của môn cần điều kiện → tính năng chưa có tác dụng thực tế.');
    }

    // 4) Thử kiểm tra cho từng sinh viên demo.
    const students = ['SV001', 'SV002', 'SV003'];
    if (openClasses.length > 0) {
        console.log('\n4) Kết quả kiểm tra tiên quyết (trạng thái hiện tại):');
        for (const maSv of students) {
            for (const lop of openClasses) {
                const result = await checkPrerequisites(
                    { query: (...args) => withClient(process.env.SHARED_DB_URL, c => c.query(...args)) },
                    {
                        ma_sv: maSv,
                        ma_mon: lop.ma_mon,
                        hoc_ky: lop.hoc_ky,
                        nam_hoc: lop.nam_hoc,
                        active_registrations: [],
                    },
                );
                const status = result.eligible ? 'ĐỦ' : 'CHƯA ĐỦ';
                console.log(`   - ${maSv} đăng ký ${lop.ma_lop} (${lop.ma_mon}): ${status}`
                    + (result.error ? ` — ${result.error}` : ''));
            }
        }
    }

    console.log('\n✅ Audit xong (không thay đổi dữ liệu).');
}

main().catch(err => {
    console.error('❌ Lỗi audit:', err.message);
    process.exitCode = 1;
});
