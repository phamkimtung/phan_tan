// registration-service/init-db.js
const fs = require('fs');
const path = require('path');

// Tự động tìm nạp node_modules từ auth-service nếu chưa cài riêng
const candidateModules = [
    path.join(__dirname, 'node_modules'),
    path.join(__dirname, '../auth-service/node_modules'),
    path.join(__dirname, '../../node_modules'),
];
for (const p of candidateModules) {
    if (fs.existsSync(p)) module.paths.push(p);
}

const dotenv = require('dotenv');

const envCandidates = [
    path.join(__dirname, '.env'),
    path.join(__dirname, '../auth-service/.env'),
    path.join(__dirname, '../../.env'),
];
for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath });
        break;
    }
}
const { pools } = require('./config/db');

async function initDatabase() {
    console.log('🔄 Đang khởi tạo bảng dữ liệu cho Service Đăng ký Học phần...');

    // Tạo bảng trên Shared DB (để quản lý tập trung hoặc làm fallback)
    // Và trên các Node DB tương ứng nếu có
    const targetPools = [
        { name: 'SHARED_DB', pool: pools.shared },
        { name: 'NODE_CNTT', pool: pools.cntt },
        { name: 'NODE_KT', pool: pools.kt },
        { name: 'NODE_CK', pool: pools.ck },
    ].filter(item => item.pool !== null);

    for (const { name, pool } of targetPools) {
        try {
            console.log(`\n📌 Cấu hình database: ${name}`);

            // 1. Bảng lớp học phần
            await pool.query(`
                CREATE TABLE IF NOT EXISTS lop_hoc_phan (
                    ma_lhp VARCHAR(30) PRIMARY KEY,
                    ma_mon VARCHAR(30) NOT NULL,
                    ten_lhp VARCHAR(150) NOT NULL,
                    ma_khoa VARCHAR(20) NOT NULL,
                    giang_vien VARCHAR(100),
                    thu INT NOT NULL,              -- Thứ 2 -> 7, Chủ nhật = 8
                    tiet_bat_dau INT NOT NULL,     -- Tiết 1 - 10
                    tiet_ket_thuc INT NOT NULL,    -- Tiết 1 - 10
                    phong_hoc VARCHAR(50),
                    so_luong_toi_da INT DEFAULT 40,
                    so_luong_hien_tai INT DEFAULT 0,
                    hoc_ky VARCHAR(20) DEFAULT 'HK1',
                    nam_hoc VARCHAR(20) DEFAULT '2026-2027',
                    trang_thai VARCHAR(20) DEFAULT 'OPEN'
                );
            `);

            // 2. Bảng kết quả đăng ký học phần
            await pool.query(`
                CREATE TABLE IF NOT EXISTS dang_ky_hoc_phan (
                    id SERIAL PRIMARY KEY,
                    ma_sv VARCHAR(30) NOT NULL,
                    ma_lhp VARCHAR(30) NOT NULL,
                    ma_mon VARCHAR(30) NOT NULL,
                    ngay_dang_ky TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    trang_thai VARCHAR(20) DEFAULT 'THANH_CONG',
                    CONSTRAINT uq_sv_lhp UNIQUE (ma_sv, ma_lhp)
                );
            `);

            // 3. Dữ liệu mẫu các lớp học phần
            await pool.query(`
                INSERT INTO lop_hoc_phan 
                    (ma_lhp, ma_mon, ten_lhp, ma_khoa, giang_vien, thu, tiet_bat_dau, tiet_ket_thuc, phong_hoc, so_luong_toi_da, so_luong_hien_tai, hoc_ky, nam_hoc, trang_thai)
                VALUES
                    ('CNTT101.01', 'CNTT101', 'Lập trình cơ bản - Lớp 01', 'CNTT', 'ThS. Nguyễn Văn Bình', 2, 1, 3, 'A1-201', 40, 0, 'HK1', '2026-2027', 'OPEN'),
                    ('CNTT101.02', 'CNTT101', 'Lập trình cơ bản - Lớp 02', 'CNTT', 'ThS. Trần Thị Hạnh', 4, 7, 9, 'A1-202', 40, 0, 'HK1', '2026-2027', 'OPEN'),
                    ('CNTT102.01', 'CNTT102', 'Cấu trúc dữ liệu & GT - Lớp 01', 'CNTT', 'TS. Lê Hoàng Nam', 3, 4, 6, 'B2-301', 35, 0, 'HK1', '2026-2027', 'OPEN'),
                    ('KT101.01', 'KT101', 'Kinh tế vi mô - Lớp 01', 'KT', 'TS. Phạm Minh Tuấn', 5, 1, 3, 'C3-102', 50, 0, 'HK1', '2026-2027', 'OPEN'),
                    ('CK101.01', 'CK101', 'Cơ học kỹ thuật - Lớp 01', 'CK', 'PGS.TS Vũ Đình Trọng', 6, 7, 9, 'D4-401', 45, 0, 'HK1', '2026-2027', 'OPEN')
                ON CONFLICT (ma_lhp) DO NOTHING;
            `);

            console.log(`  ✅ Hoàn tất thiết lập bảng và dữ liệu mẫu trên ${name}`);
        } catch (err) {
            console.error(`  ⚠️ Lỗi khi khởi tạo trên ${name}:`, err.message);
        }
    }

    console.log('\n🎉 Hoàn thành khởi tạo Schema cho Registration Service!');
    process.exit(0);
}

initDatabase();
