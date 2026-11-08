function findUnmetPrerequisites(requirements, activeRegistrations, target) {
    return requirements.filter(requirement => {
        const score = requirement.diem_so == null ? null : Number(requirement.diem_so);
        const hasPassed = requirement.trang_thai === 'DAT'
            && score !== null
            && score >= Number(requirement.diem_toi_thieu);
        const isConcurrent = requirement.loai === 'SONG_HANH'
            && activeRegistrations.some(registration =>
                registration.ma_mon === requirement.ma_mon_tien_quyet
                && registration.hoc_ky === target.hoc_ky
                && registration.nam_hoc === target.nam_hoc
            );

        return !hasPassed && !isConcurrent;
    });
}

function formatPrerequisiteError(unmetRequirements) {
    const details = unmetRequirements.map(requirement => {
        const minimum = Number(requirement.diem_toi_thieu).toFixed(1);
        const score = requirement.diem_so ?? requirement.diem_cao_nhat;
        const scoreMessage = score == null
            ? 'chưa có điểm'
            : `điểm hiện tại ${Number(score).toFixed(1)}`;

        return `${requirement.ten_mon || requirement.ma_mon_tien_quyet} (cần >= ${minimum}; ${scoreMessage})`;
    });

    return `Chưa đủ điều kiện tiên quyết: ${details.join('; ')}.`;
}

async function checkPrerequisites(sharedPool, input) {
    const { ma_sv: maSv, ma_mon: maMon, hoc_ky: hocKy, nam_hoc: namHoc } = input;
    if (![maSv, maMon, hocKy, namHoc].every(value => typeof value === 'string' && value.trim())) {
        const error = new Error('Thiếu mã sinh viên, mã môn, học kỳ hoặc năm học.');
        error.status = 400;
        throw error;
    }

    const target = { ma_mon: maMon, hoc_ky: hocKy, nam_hoc: namHoc };
    const activeRegistrations = Array.isArray(input.active_registrations)
        ? input.active_registrations
        : [];
    const result = await sharedPool.query(`
        SELECT
            dk.ma_mon_tien_quyet,
            dk.loai,
            dk.diem_toi_thieu,
            mh.ten_mon,
            ket_qua.diem_so,
            ket_qua.diem_cao_nhat,
            ket_qua.trang_thai
        FROM dieu_kien_tien_quyet dk
        LEFT JOIN danh_muc_mon_hoc mh ON mh.ma_mon = dk.ma_mon_tien_quyet
        LEFT JOIN LATERAL (
            SELECT
                MAX(diem_so) FILTER (WHERE trang_thai = 'DAT') AS diem_so,
                MAX(diem_so) AS diem_cao_nhat,
                CASE WHEN BOOL_OR(trang_thai = 'DAT') THEN 'DAT'::varchar END AS trang_thai
            FROM ket_qua_hoc_tap
            WHERE ma_sv = $1
              AND ma_mon = dk.ma_mon_tien_quyet
        ) ket_qua ON TRUE
        WHERE dk.ma_mon = $2
    `, [maSv, maMon]);

    const unmetRequirements = findUnmetPrerequisites(
        result.rows,
        activeRegistrations,
        target
    );
    return {
        eligible: unmetRequirements.length === 0,
        error: unmetRequirements.length ? formatPrerequisiteError(unmetRequirements) : null,
    };
}

module.exports = {
    checkPrerequisites,
    findUnmetPrerequisites,
    formatPrerequisiteError,
};
