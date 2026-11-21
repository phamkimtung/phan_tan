const { invalidateStudent } = require('./prerequisiteCache');

const NODE_NAMES = ['CNTT', 'KT', 'CK'];

function validateGradeInput(body = {}) {
    const maSv = typeof body.ma_sv === 'string' ? body.ma_sv.trim() : '';
    const maLop = typeof body.ma_lop === 'string' ? body.ma_lop.trim() : '';
    const rawScore = body.diem_so;
    const score = typeof rawScore === 'number'
        ? rawScore
        : typeof rawScore === 'string' && rawScore.trim()
            ? Number(rawScore)
            : Number.NaN;

    if (!maSv || !maLop || !Number.isFinite(score)
        || score < 0 || score > 10
        || Math.abs(score * 10 - Math.round(score * 10)) > 1e-8) {
        const error = new Error('Vui lòng nhập mã sinh viên, mã lớp và điểm từ 0 đến 10 (tối đa 1 chữ số thập phân).');
        error.status = 400;
        throw error;
    }

    return { maSv, maLop, score };
}

function requireNodePool(pools, node) {
    const pool = pools[node.toLowerCase()];
    if (!pool) {
        throw new Error(`Chưa cấu hình kết nối Node DB ${node}.`);
    }
    return pool;
}

async function getGradeRoster(pools, studentId = null) {
    const rosterByNode = await Promise.all(NODE_NAMES.map(async node => {
        const result = await requireNodePool(pools, node).query(`
            SELECT dk.ma_sv, dk.ma_lop, l.ma_mon, l.ma_khoa,
                   l.hoc_ky, l.nam_hoc, m.ten_mon
            FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
            JOIN mon_hoc m ON m.ma_mon = l.ma_mon
            WHERE dk.trang_thai = 'CONFIRMED'
              AND ($1::varchar IS NULL OR dk.ma_sv = $1)
            ORDER BY l.ma_mon, l.ma_lop, dk.ma_sv
        `, [studentId]);
        return result.rows;
    }));

    const roster = [...new Map(
        rosterByNode.flat().map(student => [
            JSON.stringify([student.ma_sv, student.ma_lop]),
            student,
        ])
    ).values()];
    if (roster.length === 0) return [];

    const rosterMaSvs = roster.map(student => student.ma_sv);
    const rosterMaLops = roster.map(student => student.ma_lop);
    const [studentsResult, gradesResult] = await Promise.all([
        pools.shared.query(`
            SELECT ma_sv, ho_ten
            FROM sinh_vien
            WHERE ma_sv = ANY($1::varchar[])
        `, [[...new Set(rosterMaSvs)]]),
        pools.shared.query(`
            SELECT ket_qua.ma_sv, ket_qua.ma_lop, ket_qua.diem_so,
                   ket_qua.diem_chu, ket_qua.trang_thai
            FROM ket_qua_hoc_tap ket_qua
            JOIN unnest($1::varchar[], $2::varchar[]) AS lop(ma_sv, ma_lop)
              ON lop.ma_sv = ket_qua.ma_sv AND lop.ma_lop = ket_qua.ma_lop
        `, [rosterMaSvs, rosterMaLops]),
    ]);

    const students = new Map(studentsResult.rows.map(student => [student.ma_sv, student.ho_ten]));
    const grades = new Map(gradesResult.rows.map(grade => [
        JSON.stringify([grade.ma_sv, grade.ma_lop]),
        grade,
    ]));

    return roster.map(student => {
        const grade = grades.get(JSON.stringify([student.ma_sv, student.ma_lop]));
        return {
            ...student,
            ho_ten: students.get(student.ma_sv) || null,
            diem_so: grade?.diem_so ?? null,
            diem_chu: grade?.diem_chu ?? null,
            ket_qua: grade?.trang_thai ?? null,
        };
    });
}

async function getPrerequisiteCourseRequirements(sharedPool) {
    const result = await sharedPool.query(`
        SELECT
            dk.ma_mon_tien_quyet,
            STRING_AGG(DISTINCT mon.ten_mon, ', ' ORDER BY mon.ten_mon) AS cac_mon_yeu_cau,
            MIN(dk.diem_toi_thieu) AS diem_toi_thieu
        FROM dieu_kien_tien_quyet dk
        JOIN danh_muc_mon_hoc mon ON mon.ma_mon = dk.ma_mon
        GROUP BY dk.ma_mon_tien_quyet
    `);
    return new Map(result.rows.map(row => [row.ma_mon_tien_quyet, row]));
}

async function getGradeStudents(pools) {
    const roster = await getGradeRoster(pools);
    const requirements = await getPrerequisiteCourseRequirements(pools.shared);
    const studentNames = new Map(
        roster.map(student => [student.ma_sv, student.ho_ten])
    );
    const coursesByStudent = new Map();

    for (const student of roster) {
        if (!requirements.has(student.ma_mon)) continue;
        const courses = coursesByStudent.get(student.ma_sv) || new Set();
        courses.add(student.ma_mon);
        coursesByStudent.set(student.ma_sv, courses);
    }

    return [...studentNames].map(([maSv, hoTen]) => ({
        ma_sv: maSv,
        ho_ten: hoTen,
        so_mon_tien_quyet: coursesByStudent.get(maSv)?.size || 0,
    })).sort((first, second) =>
        first.ma_sv.localeCompare(second.ma_sv)
    );
}

async function getPrerequisiteCoursesForStudent(pools, studentId) {
    if (typeof studentId !== 'string' || !studentId.trim()) {
        const error = new Error('Thiếu mã sinh viên.');
        error.status = 400;
        throw error;
    }

    const roster = await getGradeRoster(pools, studentId.trim());
    const requirements = await getPrerequisiteCourseRequirements(pools.shared);
    return roster
        .filter(student => requirements.has(student.ma_mon))
        .map(student => ({
            ...student,
            ...requirements.get(student.ma_mon),
        }));
}

async function saveGrade(pools, body) {
    const { maSv, maLop, score } = validateGradeInput(body);
    const registrations = await Promise.all(NODE_NAMES.map(async node => {
        const result = await requireNodePool(pools, node).query(`
            SELECT dk.ma_sv, dk.ma_lop, dk.hoc_ky, dk.nam_hoc,
                   l.ma_mon, l.ma_khoa
            FROM dang_ky_hoc_phan dk
            JOIN lop_hoc_phan l ON l.ma_lop = dk.ma_lop
            WHERE dk.ma_sv = $1
              AND dk.ma_lop = $2
              AND dk.trang_thai = 'CONFIRMED'
        `, [maSv, maLop]);
        return result.rows;
    }));
    const matches = registrations.flat();

    if (matches.length === 0) {
        const error = new Error('Không tìm thấy sinh viên đã xác nhận đăng ký lớp này.');
        error.status = 404;
        throw error;
    }
    if (matches.length > 1) {
        const error = new Error('Dữ liệu lớp học bị trùng giữa các node.');
        error.status = 409;
        throw error;
    }

    const enrollment = matches[0];
    const requirements = await getPrerequisiteCourseRequirements(pools.shared);
    if (!requirements.has(enrollment.ma_mon)) {
        const error = new Error('Chỉ có thể chấm điểm môn học đang là điều kiện tiên quyết của học phần khác.');
        error.status = 400;
        throw error;
    }

    const resultStatus = score >= 4 ? 'DAT' : 'KHONG_DAT';
    await pools.shared.query(`
        INSERT INTO ket_qua_hoc_tap
            (ma_sv, ma_mon, ma_lop, hoc_ky, nam_hoc, diem_so, diem_chu,
             trang_thai, nguon_du_lieu, synced_at)
        VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, 'GIANG_VIEN', CURRENT_TIMESTAMP)
        ON CONFLICT (ma_sv, ma_lop) DO UPDATE
        SET ma_mon = EXCLUDED.ma_mon,
            hoc_ky = EXCLUDED.hoc_ky,
            nam_hoc = EXCLUDED.nam_hoc,
            diem_so = EXCLUDED.diem_so,
            diem_chu = NULL,
            trang_thai = EXCLUDED.trang_thai,
            nguon_du_lieu = EXCLUDED.nguon_du_lieu,
            synced_at = CURRENT_TIMESTAMP
    `, [
        enrollment.ma_sv,
        enrollment.ma_mon,
        enrollment.ma_lop,
        enrollment.hoc_ky,
        enrollment.nam_hoc,
        score,
        resultStatus,
    ]);

    // Điểm vừa đổi -> bỏ cache tiên quyết của sinh viên để lần check sau
    // đọc lại từ Shared DB, tránh dùng trạng thái DAT/KHONG_DAT cũ.
    await invalidateStudent(enrollment.ma_sv);

    return {
        ok: true,
        diem_so: score,
        trang_thai: resultStatus,
        message: `Đã lưu điểm ${score.toFixed(1)} cho sinh viên ${maSv}.`,
    };
}

module.exports = {
    getGradeStudents,
    getGradeRoster,
    getPrerequisiteCoursesForStudent,
    saveGrade,
    validateGradeInput,
};
