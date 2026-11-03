// seed.js
const fs = require('fs');
const path = require('path');

// Tự động tìm nạp node_modules từ auth-service
const candidateModules = [
    path.join(__dirname, 'node_modules'),
    path.join(__dirname, '../../services/auth-service/node_modules'),
    path.join(__dirname, '../../node_modules'),
];
for (const p of candidateModules) {
    if (fs.existsSync(p)) module.paths.push(p);
}

const envCandidates = [
    path.join(__dirname, '.env'),
    path.join(__dirname, '../../.env'),
    path.join(__dirname, '../../services/auth-service/.env'),
];
for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
        require('dotenv').config({ path: envPath });
        break;
    }
}

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
    connectionString: process.env.SHARED_DB_URL,
    ssl: { rejectUnauthorized: false },
});

(async () => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // ============================================================
        // 1. KHOA — phải insert trước vì sinh_vien, danh_muc_mon_hoc FK tới khoa
        // ============================================================
        await client.query(`
      INSERT INTO khoa (ma_khoa, ten_khoa, ten_node, node_endpoint, kafka_topic, trang_thai)
      VALUES
        ('CNTT', 'Công nghệ thông tin', 'node_cntt', 'node_cntt:5432', 'node-cntt-events', 'ACTIVE'),
        ('KT',   'Kinh tế',             'node_kt',   'node_kt:5432',   'node-kt-events',   'ACTIVE'),
        ('CK',   'Cơ khí',              'node_ck',   'node_ck:5432',   'node-ck-events',   'ACTIVE')
      ON CONFLICT (ma_khoa) DO NOTHING;
    `);

        // ============================================================
        // 2. SINH VIÊN — email là NOT NULL, bắt buộc phải truyền
        // ============================================================
        await client.query(`
      INSERT INTO sinh_vien
        (ma_sv, ho_ten, ngay_sinh, gioi_tinh, email, so_dien_thoai,
         ma_khoa, chuyen_nganh, khoa_hoc, trang_thai)
      VALUES
        ('SV001', 'Nguyễn Văn A', '2003-01-15', 'M', 'sv001@example.edu.vn',
         '0901111111', 'CNTT', 'Khoa học máy tính', 'K2025', 'DANG_HOC'),
        ('SV002', 'Trần Thị B',   '2003-05-20', 'F', 'sv002@example.edu.vn',
         '0902222222', 'KT',   'Kinh tế học',       'K2025', 'DANG_HOC'),
        ('SV003', 'Lê Văn C',     '2002-11-08', 'M', 'sv003@example.edu.vn',
         '0903333333', 'CK',   'Cơ điện tử',        'K2024', 'DANG_HOC')
      ON CONFLICT DO NOTHING;
    `);

        // ============================================================
        // 3. DANH MỤC MÔN HỌC (metadata shared) — để test đăng ký sau này
        // ============================================================
        await client.query(`
      INSERT INTO danh_muc_mon_hoc (ma_mon, ten_mon, so_tin_chi, ma_khoa, trang_thai)
      VALUES
        ('CNTT101', 'Lập trình cơ bản',    3, 'CNTT', 'ACTIVE'),
        ('CNTT102', 'Cấu trúc dữ liệu',    4, 'CNTT', 'ACTIVE'),
        ('KT101',   'Kinh tế vi mô',       3, 'KT',   'ACTIVE'),
        ('CK101',   'Cơ học kỹ thuật',     3, 'CK',   'ACTIVE')
      ON CONFLICT (ma_mon) DO NOTHING;
    `);

        // ============================================================
        // 4. ĐIỀU KIỆN TIÊN QUYẾT (demo: CNTT102 cần CNTT101)
        // ============================================================
        await client.query(`
      INSERT INTO dieu_kien_tien_quyet (ma_mon, ma_mon_tien_quyet, loai, diem_toi_thieu, ghi_chu)
      VALUES
        ('CNTT102', 'CNTT101', 'TIEN_QUYET', 4.0, 'Phải hoàn thành CNTT101 đạt >= 4.0')
      ON CONFLICT (ma_mon, ma_mon_tien_quyet) DO NOTHING;
    `);

        // ============================================================
        // 5. ĐỢT ĐĂNG KÝ (demo)
        // ============================================================
        await client.query(`
      INSERT INTO dot_dang_ky (hoc_ky, nam_hoc, thoi_gian_bat_dau, thoi_gian_ket_thuc, trang_thai, ghi_chu)
      VALUES ('HK1', '2026-2027', '2026-08-01 08:00:00', '2026-08-15 17:00:00', 'DANG_MO', 'Đợt đăng ký HK1 2026-2027')
      ON CONFLICT (hoc_ky, nam_hoc) DO NOTHING;
    `);

        // ============================================================
        // 6. TÀI KHOẢN — băm mật khẩu bằng bcrypt (cost 10)
        // ============================================================
        const hash = await bcrypt.hash('123456', 10);

        // 6a. admin (không gắn ma_sv)
        await client.query(`
      INSERT INTO tai_khoan (username, password_hash, ma_sv, vai_tro, trang_thai)
      VALUES ('admin', $1, NULL, 'ADMIN', 'ACTIVE')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;
    `, [hash]);

        // 6b. sinh viên
        await client.query(`
      INSERT INTO tai_khoan (username, password_hash, ma_sv, vai_tro, trang_thai)
      VALUES
        ('sv001', $1, 'SV001', 'SINH_VIEN', 'ACTIVE'),
        ('sv002', $1, 'SV002', 'SINH_VIEN', 'ACTIVE'),
        ('sv003', $1, 'SV003', 'SINH_VIEN', 'ACTIVE')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;
    `, [hash]);

        // 6c. giảng viên (demo — chưa có bảng giang_vien ở shared DB, nên ma_sv = NULL)
        await client.query(`
      INSERT INTO tai_khoan (username, password_hash, ma_sv, vai_tro, trang_thai)
      VALUES ('gv001', $1, NULL, 'GIANG_VIEN', 'ACTIVE')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;
    `, [hash]);

        await client.query('COMMIT');

        // ============================================================
        // IN KẾT QUẢ
        // ============================================================
        const count = await client.query('SELECT vai_tro, COUNT(*) AS n FROM tai_khoan GROUP BY vai_tro ORDER BY vai_tro');
        console.log('\n✅ Seed xong.');
        console.log('   Mật khẩu chung cho tất cả tài khoản: 123456');
        console.log('   Tài khoản demo:');
        console.log('     - admin  (ADMIN)');
        console.log('     - gv001  (GIANG_VIEN)');
        console.log('     - sv001  (SINH_VIEN, CNTT)');
        console.log('     - sv002  (SINH_VIEN, KT)');
        console.log('     - sv003  (SINH_VIEN, CK)');
        console.log('\n   Số lượng theo vai trò:');
        for (const row of count.rows) {
            console.log(`     ${row.vai_tro}: ${row.n}`);
        }
    } catch (e) {
        await client.query('ROLLBACK');
        console.error('❌ Lỗi seed:', e.message);
        if (e.detail) console.error('   Detail:', e.detail);
        if (e.hint) console.error('   Hint:', e.hint);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
})();
