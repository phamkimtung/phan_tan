const {
    getCatalog,
    getStudentGrades,
} = require('./prerequisiteCache');

function isRequirementMet(requirement, activeRegistrations, target) {
    const score = requirement.diem_so == null ? null : Number(requirement.diem_so);
    const threshold = Number(requirement.diem_toi_thieu ?? 0);
    const hasPassed = requirement.trang_thai === 'DAT'
        && score !== null
        && Number.isFinite(score)
        && score >= threshold;

    if (hasPassed) return true;

    // Môn song hành: được phép đăng ký cùng học kỳ/năm học với môn đang xét.
    return requirement.loai === 'SONG_HANH'
        && activeRegistrations.some(registration =>
            registration.ma_mon === requirement.ma_mon_tien_quyet
            && registration.hoc_ky === target.hoc_ky
            && registration.nam_hoc === target.nam_hoc
        );
}

function findUnmetPrerequisites(requirements, activeRegistrations, target) {
    return requirements.filter(requirement =>
        !isRequirementMet(requirement, activeRegistrations, target)
    );
}

// Trả thông tin đầy đủ để UI hiển thị: môn nào, cần bao nhiêu điểm, hiện tại ra sao.
function describeRequirement(requirement, activeRegistrations, target) {
    return {
        ma_mon: requirement.ma_mon_tien_quyet,
        ten_mon: requirement.ten_mon || requirement.ma_mon_tien_quyet,
        loai: requirement.loai,
        diem_toi_thieu: Number(requirement.diem_toi_thieu ?? 0),
        diem_so: requirement.diem_so == null ? null : Number(requirement.diem_so),
        diem_cao_nhat: requirement.diem_cao_nhat == null
            ? null
            : Number(requirement.diem_cao_nhat),
        trang_thai: requirement.trang_thai || null,
        dat: isRequirementMet(requirement, activeRegistrations, target),
    };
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

/**
 * Ghép quy tắc tiên quyết với điểm đã đạt của sinh viên.
 * Dữ liệu lấy từ cache read-model (xem prerequisiteCache.js), không query
 * Shared DB cho từng môn nữa.
 */
function withStudentGrades(requirement, grades) {
    const grade = grades[requirement.ma_mon_tien_quyet] || null;
    return {
        ...requirement,
        diem_so: grade ? grade.diem_so : null,
        diem_cao_nhat: grade ? grade.diem_cao_nhat : null,
        trang_thai: grade ? grade.trang_thai : null,
    };
}

async function loadContext(sharedPool, maSv, options = {}) {
    const [catalog, grades] = await Promise.all([
        getCatalog(sharedPool, options),
        getStudentGrades(sharedPool, maSv, options),
    ]);
    return { catalog, grades };
}

async function checkPrerequisites(sharedPool, input, options = {}) {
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
    const { catalog, grades } = await loadContext(sharedPool, maSv, options);
    const requirements = (catalog.bySubject[maMon] || [])
        .map(requirement => withStudentGrades(requirement, grades));

    const unmetRequirements = findUnmetPrerequisites(
        requirements,
        activeRegistrations,
        target
    );
    return {
        eligible: unmetRequirements.length === 0,
        error: unmetRequirements.length ? formatPrerequisiteError(unmetRequirements) : null,
    };
}

// Kiểm tra hàng loạt — dùng cho UI hiển thị "đủ / thiếu điều kiện tiên quyết"
// và cho confirm-all. Catalog + điểm chỉ nạp một lần (thường trúng cache).
async function checkPrerequisitesBatch(sharedPool, input = {}, options = {}) {
    const maSv = typeof input.ma_sv === 'string' ? input.ma_sv.trim() : '';
    if (!maSv) {
        const error = new Error('Thiếu mã sinh viên.');
        error.status = 400;
        throw error;
    }

    const rawTargets = Array.isArray(input.targets) ? input.targets : [];
    if (rawTargets.length > 100) {
        const error = new Error('Chỉ được kiểm tra tối đa 100 môn mỗi lần.');
        error.status = 400;
        throw error;
    }

    // Mỗi môn chỉ cần kiểm tra một lần; học kỳ/năm học ảnh hưởng môn SONG_HANH.
    const targets = new Map();
    for (const item of rawTargets) {
        if (!item || typeof item.ma_mon !== 'string' || !item.ma_mon.trim()) {
            const error = new Error('Mỗi môn cần có mã môn (ma_mon).');
            error.status = 400;
            throw error;
        }
        const maMon = item.ma_mon.trim();
        if (!targets.has(maMon)) {
            targets.set(maMon, {
                ma_mon: maMon,
                hoc_ky: typeof item.hoc_ky === 'string' ? item.hoc_ky.trim() : '',
                nam_hoc: typeof item.nam_hoc === 'string' ? item.nam_hoc.trim() : '',
            });
        }
    }

    if (targets.size === 0) return { results: {} };

    const activeRegistrations = Array.isArray(input.active_registrations)
        ? input.active_registrations
        : [];
    const { catalog, grades } = await loadContext(sharedPool, maSv, options);

    const results = {};
    for (const target of targets.values()) {
        const requirements = (catalog.bySubject[target.ma_mon] || [])
            .map(requirement => withStudentGrades(requirement, grades));
        const unmet = findUnmetPrerequisites(requirements, activeRegistrations, target);
        results[target.ma_mon] = {
            eligible: unmet.length === 0,
            error: unmet.length ? formatPrerequisiteError(unmet) : null,
            requirements: requirements.map(requirement =>
                describeRequirement(requirement, activeRegistrations, target)
            ),
        };
    }

    return { results };
}

module.exports = {
    checkPrerequisites,
    checkPrerequisitesBatch,
    describeRequirement,
    findUnmetPrerequisites,
    formatPrerequisiteError,
    isRequirementMet,
};
