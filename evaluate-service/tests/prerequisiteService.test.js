const test = require('node:test');
const assert = require('node:assert/strict');
const {
    checkPrerequisites,
    checkPrerequisitesBatch,
    describeRequirement,
    findUnmetPrerequisites,
    formatPrerequisiteError,
    isRequirementMet,
} = require('../services/prerequisiteService');
const {
    getGradeStudents,
    getGradeRoster,
    getPrerequisiteCoursesForStudent,
    saveGrade,
    validateGradeInput,
} = require('../services/gradeService');

const target = { hoc_ky: 'HK1', nam_hoc: '2026-2027' };

test('requires a passing prerequisite score at or above its threshold', () => {
    const requirement = {
        ma_mon_tien_quyet: 'CNTT101',
        ten_mon: 'Lập trình cơ bản',
        loai: 'TIEN_QUYET',
        diem_toi_thieu: '5.0',
        diem_so: '5.0',
        trang_thai: 'DAT',
    };

    assert.deepEqual(findUnmetPrerequisites([requirement], [], target), []);
    assert.equal(
        findUnmetPrerequisites([{ ...requirement, diem_so: '4.9' }], [], target).length,
        1
    );
    assert.equal(
        findUnmetPrerequisites([{ ...requirement, trang_thai: 'KHONG_DAT' }], [], target).length,
        1
    );
});

test('allows a concurrent prerequisite only in the same semester and academic year', () => {
    const requirement = {
        ma_mon_tien_quyet: 'CNTT101',
        loai: 'SONG_HANH',
        diem_toi_thieu: '4.0',
        diem_so: null,
        trang_thai: null,
    };
    const concurrentCourse = {
        ma_mon: 'CNTT101',
        hoc_ky: 'HK1',
        nam_hoc: '2026-2027',
        trang_thai: 'PENDING',
    };

    assert.deepEqual(findUnmetPrerequisites([requirement], [concurrentCourse], target), []);
    assert.equal(
        findUnmetPrerequisites([requirement], [{ ...concurrentCourse, hoc_ky: 'HK2' }], target).length,
        1
    );
});

test('reports the highest recorded score when no passing grade exists', () => {
    assert.equal(
        formatPrerequisiteError([{
            ma_mon_tien_quyet: 'CNTT101',
            ten_mon: 'Lập trình cơ bản',
            diem_toi_thieu: '4.0',
            diem_so: null,
            diem_cao_nhat: '3.5',
        }]),
        'Chưa đủ điều kiện tiên quyết: Lập trình cơ bản (cần >= 4.0; điểm hiện tại 3.5).'
    );
});

test('checks prerequisites through the shared database', async () => {
    const sharedPool = {
        query: async () => ({ rows: [] }),
    };

    assert.deepEqual(await checkPrerequisites(sharedPool, {
        ma_sv: 'SV001',
        ma_mon: 'CNTT102',
        ...target,
        active_registrations: [],
    }), { eligible: true, error: null });
});

test('checks many subjects in one batch and reflects concurrent registration', async () => {
    let queryCalls = 0;
    const sharedPool = {
        query: async () => {
            queryCalls += 1;
            return {
                rows: [
                    {
                        ma_mon: 'CNTT201',
                        ma_mon_tien_quyet: 'CNTT101',
                        ten_mon: 'Lập trình căn bản',
                        loai: 'TIEN_QUYET',
                        diem_toi_thieu: '5.0',
                        diem_so: '6.0',
                        diem_cao_nhat: '6.0',
                        trang_thai: 'DAT',
                    },
                    {
                        ma_mon: 'CNTT201',
                        ma_mon_tien_quyet: 'KT101',
                        ten_mon: 'Nguyên lý kế toán',
                        loai: 'SONG_HANH',
                        diem_toi_thieu: '4.0',
                        diem_so: null,
                        diem_cao_nhat: null,
                        trang_thai: null,
                    },
                    {
                        ma_mon: 'KT101',
                        ma_mon_tien_quyet: 'CNTT101',
                        ten_mon: 'Lập trình căn bản',
                        loai: 'SONG_HANH',
                        diem_toi_thieu: '4.0',
                        diem_so: null,
                        diem_cao_nhat: null,
                        trang_thai: null,
                    },
                ],
            };
        },
    };

    // Cố tình lặp CNTT201 để chắc chắn batch khử trùng theo mã môn.
    const targets = [
        { ma_mon: 'CNTT201', hoc_ky: 'HK1', nam_hoc: '2026-2027' },
        { ma_mon: 'KT101', hoc_ky: 'HK1', nam_hoc: '2026-2027' },
        { ma_mon: 'CNTT102', hoc_ky: 'HK1', nam_hoc: '2026-2027' },
        { ma_mon: 'CNTT201', hoc_ky: 'HK1', nam_hoc: '2026-2027' },
    ];

    const withoutConcurrent = await checkPrerequisitesBatch(sharedPool, {
        ma_sv: 'SV001',
        targets,
        active_registrations: [],
    });

    assert.equal(queryCalls, 1, 'chỉ một query cho toàn bộ môn');
    assert.equal(withoutConcurrent.results.CNTT201.eligible, false);
    assert.match(withoutConcurrent.results.CNTT201.error, /Nguyên lý kế toán/);
    assert.equal(withoutConcurrent.results.KT101.eligible, false);
    assert.deepEqual(withoutConcurrent.results.CNTT102, {
        eligible: true,
        error: null,
        requirements: [],
    });
    assert.equal(withoutConcurrent.results.CNTT201.requirements.length, 2);

    const withConcurrent = await checkPrerequisitesBatch(sharedPool, {
        ma_sv: 'SV001',
        targets,
        active_registrations: [{
            ma_mon: 'KT101',
            hoc_ky: 'HK1',
            nam_hoc: '2026-2027',
            trang_thai: 'PENDING',
        }],
    });

    assert.equal(withConcurrent.results.CNTT201.eligible, true);
    assert.equal(withConcurrent.results.KT101.eligible, false);
    assert.equal(
        withConcurrent.results.CNTT201.requirements.find(row => row.ma_mon === 'KT101').dat,
        true,
    );
});

test('rejects invalid batch requests and returns empty results for no targets', async () => {
    const pool = { query: async () => ({ rows: [] }) };

    await assert.rejects(
        checkPrerequisitesBatch(pool, { targets: [] }),
        { status: 400 },
    );
    await assert.rejects(
        checkPrerequisitesBatch(pool, { ma_sv: 'SV001', targets: [{ hoc_ky: 'HK1' }] }),
        { status: 400 },
    );
    await assert.rejects(
        checkPrerequisitesBatch(pool, {
            ma_sv: 'SV001',
            targets: Array.from({ length: 101 }, (_, index) => ({ ma_mon: `M${index}` })),
        }),
        { status: 400 },
    );
    assert.deepEqual(
        await checkPrerequisitesBatch(pool, { ma_sv: 'SV001', targets: [] }),
        { results: {} },
    );
});

test('describeRequirement exposes score details for the UI', () => {
    const requirement = {
        ma_mon_tien_quyet: 'CNTT101',
        ten_mon: 'Lập trình căn bản',
        loai: 'TIEN_QUYET',
        diem_toi_thieu: '4.0',
        diem_so: null,
        diem_cao_nhat: '3.5',
        trang_thai: null,
    };

    assert.deepEqual(describeRequirement(requirement, [], target), {
        ma_mon: 'CNTT101',
        ten_mon: 'Lập trình căn bản',
        loai: 'TIEN_QUYET',
        diem_toi_thieu: 4,
        diem_so: null,
        diem_cao_nhat: 3.5,
        trang_thai: null,
        dat: false,
    });
    assert.equal(isRequirementMet({ ...requirement, diem_so: '8.0', trang_thai: 'DAT' }, [], target), true);
});

test('rejects invalid prerequisite requests and invalid grades', async () => {    await assert.rejects(
        checkPrerequisites({ query: async () => ({ rows: [] }) }, {}),
        { status: 400 }
    );
    assert.deepEqual(validateGradeInput({ ma_sv: 'SV001', ma_lop: 'LHP1', diem_so: '8.5' }), {
        maSv: 'SV001',
        maLop: 'LHP1',
        score: 8.5,
    });
    assert.throws(
        () => validateGradeInput({ ma_sv: 'SV001', ma_lop: 'LHP1', diem_so: '10.05' }),
        { status: 400 }
    );
});

test('lists confirmed students with their current saved scores', async () => {
    const emptyNode = { query: async () => ({ rows: [] }) };
    const pools = {
        cntt: {
            query: async () => ({
                rows: [{
                    ma_sv: 'SV001',
                    ma_lop: 'LHP1',
                    ma_mon: 'CNTT101',
                    ma_khoa: 'CNTT',
                    hoc_ky: 'HK1',
                    nam_hoc: '2026-2027',
                    ten_mon: 'Lập trình cơ bản',
                }],
            }),
        },
        kt: emptyNode,
        ck: emptyNode,
        shared: {
            query: async sql => {
                if (sql.includes('FROM sinh_vien')) {
                    return { rows: [{ ma_sv: 'SV001', ho_ten: 'Nguyễn Văn A' }] };
                }
                if (sql.includes('dieu_kien_tien_quyet')) {
                    return {
                        rows: [{
                            ma_mon_tien_quyet: 'CNTT101',
                            cac_mon_yeu_cau: 'Cơ sở dữ liệu',
                            diem_toi_thieu: '4.0',
                        }],
                    };
                }
                if (sql.includes('ket_qua_hoc_tap')) {
                    return { rows: [{ ma_sv: 'SV001', ma_lop: 'LHP1', diem_so: '8.5', trang_thai: 'DAT' }] };
                }
                return { rows: [] };
            },
        },
    };

    const roster = await getGradeRoster(pools);
    assert.equal(roster.length, 1);
    assert.equal(roster[0].ho_ten, 'Nguyễn Văn A');
    assert.equal(roster[0].diem_so, '8.5');
    assert.equal(roster[0].ket_qua, 'DAT');
});

test('saves grades only for confirmed enrollments and records pass status', async () => {
    const savedGrade = { values: null };
    const nodePool = {
        query: async () => ({
            rows: [{
                ma_sv: 'SV001',
                ma_lop: 'LHP1',
                ma_mon: 'CNTT101',
                ma_khoa: 'CNTT',
                hoc_ky: 'HK1',
                nam_hoc: '2026-2027',
            }],
        }),
    };
    const pools = {
        cntt: nodePool,
        kt: { query: async () => ({ rows: [] }) },
        ck: { query: async () => ({ rows: [] }) },
        shared: {
            query: async (_sql, values) => {
                if (_sql.includes('dieu_kien_tien_quyet')) {
                    return {
                        rows: [{
                            ma_mon_tien_quyet: 'CNTT101',
                            cac_mon_yeu_cau: 'Cơ sở dữ liệu',
                            diem_toi_thieu: '4.0',
                        }],
                    };
                }
                savedGrade.values = values;
                return { rowCount: 1 };
            },
        },
    };

    const result = await saveGrade(pools, {
        ma_sv: 'SV001',
        ma_lop: 'LHP1',
        diem_so: '8.5',
    });
    assert.equal(result.trang_thai, 'DAT');
    assert.equal(savedGrade.values[5], 8.5);
    assert.equal(savedGrade.values[6], 'DAT');
});

test('lists students first and counts gradeable prerequisite courses', async () => {
    const nodePool = {
        query: async () => ({
            rows: [
                { ma_sv: 'SV001', ma_lop: 'LHP1', ma_mon: 'CNTT101' },
                { ma_sv: 'SV001', ma_lop: 'LHP2', ma_mon: 'CNTT102' },
            ],
        }),
    };
    const pools = {
        cntt: nodePool,
        kt: { query: async () => ({ rows: [] }) },
        ck: { query: async () => ({ rows: [] }) },
        shared: {
            query: async sql => {
                if (sql.includes('dieu_kien_tien_quyet')) {
                    return { rows: [{ ma_mon_tien_quyet: 'CNTT101' }] };
                }
                if (sql.includes('FROM sinh_vien')) {
                    return { rows: [{ ma_sv: 'SV001', ho_ten: 'Nguyễn Văn A' }] };
                }
                return { rows: [] };
            },
        },
    };

    assert.deepEqual(await getGradeStudents(pools), [{
        ma_sv: 'SV001',
        ho_ten: 'Nguyễn Văn A',
        so_mon_tien_quyet: 1,
    }]);
});

test('shows only a selected student’s confirmed prerequisite courses', async () => {
    const nodePool = {
        query: async (_sql, values) => {
            assert.deepEqual(values, ['SV001']);
            return {
                rows: [
                    { ma_sv: 'SV001', ma_lop: 'LHP1', ma_mon: 'CNTT101', diem_so: null },
                    { ma_sv: 'SV001', ma_lop: 'LHP2', ma_mon: 'CNTT102', diem_so: null },
                ],
            };
        },
    };
    const pools = {
        cntt: nodePool,
        kt: nodePool,
        ck: nodePool,
        shared: {
            query: async sql => sql.includes('dieu_kien_tien_quyet')
                ? { rows: [{ ma_mon_tien_quyet: 'CNTT101', cac_mon_yeu_cau: 'Cơ sở dữ liệu' }] }
                : { rows: [] },
        },
    };

    const courses = await getPrerequisiteCoursesForStudent(pools, 'SV001');
    assert.equal(courses.length, 1);
    assert.equal(courses[0].ma_mon, 'CNTT101');
    assert.equal(courses[0].cac_mon_yeu_cau, 'Cơ sở dữ liệu');
});
