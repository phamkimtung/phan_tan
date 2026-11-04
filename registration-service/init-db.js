// registration-service/init-db.js
// Bảng đã được tạo trên NeonDB bằng pgAdmin. File này CHỈ seed dữ liệu mẫu.
const { Pool } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const NODE_NAME = process.env.NODE_NAME || 'CNTT';
const connectionString = process.env[`NODE_${NODE_NAME}_URL`];

if (!connectionString) {
    console.error(`❌ Thiếu NODE_${NODE_NAME}_URL trong .env`);
    process.exit(1);
}

const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

const HK = 'HK1';
const NH = '2026-2027';

const MOCK = {
    CNTT: {
        giang_vien: [
            { ma_gv: 'GV_CNTT_001', ho_ten: 'TS. Nguyễn Văn An', email: 'an@cntt.edu.vn', hoc_vi: 'TS' },
            { ma_gv: 'GV_CNTT_002', ho_ten: 'ThS. Trần Thị Bình', email: 'binh@cntt.edu.vn', hoc_vi: 'ThS' },
        ],
        mon_hoc: [
            { ma_mon: 'CNTT101', ten_mon: 'Lập trình Web', so_tin_chi: 3, loai_mon: 'BAT_BUOC' },
            { ma_mon: 'CNTT102', ten_mon: 'Cơ sở dữ liệu', so_tin_chi: 3, loai_mon: 'BAT_BUOC' },
        ],
        lop_hoc_phan: [
            { ma_lop: 'LHP_CNTT_01', ma_mon: 'CNTT101', ma_gv: 'GV_CNTT_001', si_so_toi_da: 50, phong_hoc: 'A101' },
            { ma_lop: 'LHP_CNTT_02', ma_mon: 'CNTT102', ma_gv: 'GV_CNTT_002', si_so_toi_da: 50, phong_hoc: 'A102' },
        ],
        lich_hoc: [
            { ma_lop: 'LHP_CNTT_01', thu: 2, tiet_bat_dau: 1, tiet_ket_thuc: 3, phong_hoc: 'A101' },
            { ma_lop: 'LHP_CNTT_02', thu: 3, tiet_bat_dau: 4, tiet_ket_thuc: 6, phong_hoc: 'A102' },
        ],
    },
    KT: {
        giang_vien: [{ ma_gv: 'GV_KT_001', ho_ten: 'TS. Lê Văn Cường', email: 'cuong@kt.edu.vn', hoc_vi: 'TS' }],
        mon_hoc: [{ ma_mon: 'KT101', ten_mon: 'Kinh tế vi mô', so_tin_chi: 3, loai_mon: 'BAT_BUOC' }],
        lop_hoc_phan: [{ ma_lop: 'LHP_KT_01', ma_mon: 'KT101', ma_gv: 'GV_KT_001', si_so_toi_da: 40, phong_hoc: 'B201' }],
        lich_hoc: [{ ma_lop: 'LHP_KT_01', thu: 4, tiet_bat_dau: 1, tiet_ket_thuc: 3, phong_hoc: 'B201' }],
    },
    CK: {
        giang_vien: [{ ma_gv: 'GV_CK_001', ho_ten: 'PGS. Phạm Văn Dũng', email: 'dung@ck.edu.vn', hoc_vi: 'PGS' }],
        mon_hoc: [{ ma_mon: 'CK101', ten_mon: 'Cơ học lý thuyết', so_tin_chi: 3, loai_mon: 'BAT_BUOC' }],
        lop_hoc_phan: [{ ma_lop: 'LHP_CK_01', ma_mon: 'CK101', ma_gv: 'GV_CK_001', si_so_toi_da: 30, phong_hoc: 'C301' }],
        lich_hoc: [{ ma_lop: 'LHP_CK_01', thu: 5, tiet_bat_dau: 7, tiet_ket_thuc: 9, phong_hoc: 'C301' }],
    },
};

async function seed() {
    console.log(`\n📌 Seed dữ liệu mẫu cho Node ${NODE_NAME}...`);
    const data = MOCK[NODE_NAME];
    if (!data) {
        console.error(`❌ Không có mock data cho node ${NODE_NAME}`);
        return;
    }

    try {
        for (const gv of data.giang_vien) {
            await pool.query(`
                INSERT INTO giang_vien (ma_gv, ho_ten, email, hoc_vi, ma_khoa, trang_thai)
                VALUES ($1, $2, $3, $4, $5, 'ACTIVE')
                ON CONFLICT (ma_gv) DO NOTHING
            `, [gv.ma_gv, gv.ho_ten, gv.email, gv.hoc_vi, NODE_NAME]);
        }

        for (const mh of data.mon_hoc) {
            await pool.query(`
                INSERT INTO mon_hoc (ma_mon, ten_mon, so_tin_chi, loai_mon, ma_khoa, trang_thai)
                VALUES ($1, $2, $3, $4, $5, 'ACTIVE')
                ON CONFLICT (ma_mon) DO NOTHING
            `, [mh.ma_mon, mh.ten_mon, mh.so_tin_chi, mh.loai_mon, NODE_NAME]);
        }

        for (const l of data.lop_hoc_phan) {
            // si_so_toi_da = 50, si_so_da_dang_ky = 0, si_so_con_lai = 50 (thỏa CHECK)
            await pool.query(`
                INSERT INTO lop_hoc_phan
                    (ma_lop, ma_mon, ma_khoa, ma_gv, hoc_ky, nam_hoc,
                     si_so_toi_da, si_so_da_dang_ky, si_so_con_lai, phong_hoc, trang_thai)
                VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $7, $8, 'MO')
                ON CONFLICT (ma_lop) DO NOTHING
            `, [l.ma_lop, l.ma_mon, NODE_NAME, l.ma_gv, HK, NH, l.si_so_toi_da, l.phong_hoc]);
        }

        for (const lh of data.lich_hoc) {
            const exist = await pool.query(`
                SELECT 1 FROM lich_hoc
                WHERE ma_lop = $1 AND thu = $2 AND tiet_bat_dau = $3
            `, [lh.ma_lop, lh.thu, lh.tiet_bat_dau]);
            if (exist.rowCount === 0) {
                await pool.query(`
                    INSERT INTO lich_hoc (ma_lop, thu, tiet_bat_dau, tiet_ket_thuc, phong_hoc)
                    VALUES ($1, $2, $3, $4, $5)
                `, [lh.ma_lop, lh.thu, lh.tiet_bat_dau, lh.tiet_ket_thuc, lh.phong_hoc]);
            }
        }

        console.log(`✅ Seed thành công cho Node ${NODE_NAME}`);
    } catch (err) {
        console.error(`❌ Lỗi seed ${NODE_NAME}:`, err.message);
    } finally {
        await pool.end();
    }
}

seed();