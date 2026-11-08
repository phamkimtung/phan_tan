// frontend/js/dashboard.js
document.addEventListener('DOMContentLoaded', async () => {
    function formatDate(val) {
        return val ? new Date(val).toLocaleString('vi-VN') : '—';
    }

    const f = {
        maLop: c => c.ma_lop ?? c.ma_lhp ?? '?',
        tenMon: c => c.ten_mon ?? c.ten_lhp ?? c.ma_mon ?? '—',
        soTC: c => c.so_tin_chi ?? 3,
        maKhoa: c => c.ma_khoa ?? '—',
        gv: c => c.ten_gv ?? c.giang_vien ?? c.ma_gv ?? '—',
        siSoDa: c => c.si_so_da_dang_ky ?? c.so_luong_hien_tai ?? 0,
        siSoToiDa: c => c.si_so_toi_da ?? c.so_luong_toi_da ?? 0,
    };

    function formatLichHoc(c) {
        if (Array.isArray(c.lich_hoc) && c.lich_hoc.length) {
            return c.lich_hoc
                .map(l => `Thứ ${l.thu} (Tiết ${l.tiet_bat_dau}-${l.tiet_ket_thuc})`)
                .join(', ');
        }
        if (c.thu != null && c.tiet_bat_dau != null) {
            return `Thứ ${c.thu} (Tiết ${c.tiet_bat_dau}-${c.tiet_ket_thuc})`;
        }
        return '—';
    }

    function getClassSessions(c) {
        if (Array.isArray(c.lich_hoc)) return c.lich_hoc;
        if (typeof c.lich_hoc === 'string') {
            try {
                const sessions = JSON.parse(c.lich_hoc);
                return Array.isArray(sessions) ? sessions : [];
            } catch (err) {
                console.error('[Schedule UI Error] Invalid class schedule data.', err);
            }
        }
        if (c.thu != null && c.tiet_bat_dau != null) {
            return [{
                thu: c.thu,
                tiet_bat_dau: c.tiet_bat_dau,
                tiet_ket_thuc: c.tiet_ket_thuc,
                phong_hoc: c.phong_hoc,
            }];
        }
        return [];
    }

    function formatPhongHoc(c) {
        if (Array.isArray(c.lich_hoc) && c.lich_hoc.length) {
            const rooms = [...new Set(c.lich_hoc.map(l => l.phong_hoc).filter(Boolean))];
            if (rooms.length) return rooms.join(', ');
        }
        return c.phong_hoc || '—';
    }

    try {
        const res = await fetch('/api/me');
        if (!res.ok) {
            window.location.href = '/login.html';
            return;
        }
        const me = await res.json();

        const who = document.getElementById('who');
        if (who) who.textContent = me.ho_ten ? `${me.ho_ten} (${me.username})` : me.username;

        const infoCard = document.getElementById('userInfoCard');
        if (infoCard) {
            infoCard.innerHTML = `
                <div class="info-item"><b>Mã tài khoản</b><span>#${me.ma_tk}</span></div>
                <div class="info-item"><b>Tên đăng nhập</b><span>${me.username}</span></div>
                <div class="info-item"><b>Vai trò</b><span><span class="badge badge-role">${me.vai_tro}</span></span></div>
                <div class="info-item"><b>Trạng thái</b><span><span class="badge ${me.trang_thai === 'ACTIVE' ? 'badge-active' : 'badge-locked'}">${me.trang_thai}</span></span></div>
                ${me.ma_sv ? `
                    <div class="info-item"><b>Mã sinh viên</b><span>${me.ma_sv}</span></div>
                    <div class="info-item"><b>Họ và tên</b><span>${me.ho_ten || '—'}</span></div>
                    <div class="info-item"><b>Email</b><span>${me.email || '—'}</span></div>
                    <div class="info-item"><b>Khoa</b><span>${me.ten_khoa ? `${me.ten_khoa} (${me.ma_khoa})` : (me.ma_khoa || '—')}</span></div>
                    <div class="info-item"><b>Khóa học / Ngành</b><span>${me.khoa_hoc || '—'} / ${me.chuyen_nganh || '—'}</span></div>
                ` : ''}
                <div class="info-item"><b>Lần đăng nhập gần nhất</b><span>${formatDate(me.last_login)}</span></div>
                <div class="info-item"><b>Ngày tạo tài khoản</b><span>${formatDate(me.created_at)}</span></div>
            `;
        }

        const adminBox = document.getElementById('adminBox');
        if (me.vai_tro === 'ADMIN' && adminBox) {
            adminBox.style.display = 'block';
            const adminRes = await fetch('/api/accounts');
            if (adminRes.ok) {
                const list = await adminRes.json();
                const accountTableBody = document.getElementById('accountTableBody');
                if (accountTableBody) {
                    accountTableBody.innerHTML = list.map(r => `
                        <tr>
                            <td>${r.ma_tk}</td>
                            <td><b>${r.username}</b></td>
                            <td>${r.ho_ten || '—'}</td>
                            <td>${r.ma_sv || '—'}</td>
                            <td>${r.ma_khoa || '—'}</td>
                            <td><span class="badge badge-role">${r.vai_tro}</span></td>
                            <td><span class="badge ${r.trang_thai === 'ACTIVE' ? 'badge-active' : 'badge-locked'}">${r.trang_thai}</span></td>
                            <td>${formatDate(r.last_login)}</td>
                            <td>${formatDate(r.created_at)}</td>
                        </tr>
                    `).join('');
                }
            }
        }

        const regBox = document.getElementById('studentRegistrationBox');
        if (me.ma_sv && regBox) {
            regBox.style.display = 'block';
            initRegistrationUI();
        }
    } catch (err) {
        console.error(err);
        window.location.href = '/login.html';
    }

    function initRegistrationUI() {
        const alertBox = document.getElementById('registrationAlert');
        const periodBadge = document.getElementById('registrationPeriodBadge');
        const myClassesTbody = document.getElementById('myClassesTableBody');
        const scheduleGrid = document.getElementById('scheduleGrid');
        const scheduleEmpty = document.getElementById('scheduleEmpty');
        const scheduleClassCount = document.getElementById('scheduleClassCount');
        const editableClassesTbody = document.getElementById('editableClassesTableBody');
        const openClassesTbody = document.getElementById('openClassesTableBody');
        const registeredClassesPanel = document.getElementById('registeredClassesPanel');
        const openClassesPanel = document.getElementById('openClassesPanel');
        const registeredCountBadge = document.getElementById('registeredCountBadge');
        const btnConfirmAll = document.getElementById('btnConfirmAll');
        const btnRefresh = document.getElementById('btnRefreshClasses');
        const departmentTabs = document.getElementById('departmentTabs');
        let availableClasses = [];
        let activeDepartment = 'ALL';
        let registeredClassSet = new Set();

        const departmentNames = {
            CNTT: 'Công nghệ thông tin',
            KT: 'Kinh tế',
            CK: 'Cơ khí',
        };

        function renderSchedule(classes) {
            if (!scheduleGrid) return;

            const days = [
                { value: 2, label: 'Thứ 2' },
                { value: 3, label: 'Thứ 3' },
                { value: 4, label: 'Thứ 4' },
                { value: 5, label: 'Thứ 5' },
                { value: 6, label: 'Thứ 6' },
                { value: 7, label: 'Thứ 7' },
                { value: 8, label: 'Chủ nhật' },
            ];
            const colors = ['cyan', 'blue', 'violet', 'green', 'amber'];
            const sessions = classes.flatMap((course, courseIndex) =>
                getClassSessions(course).map(session => ({ course, session, courseIndex }))
            ).filter(({ session }) => {
                const day = Number(session.thu) === 1 ? 8 : Number(session.thu);
                const start = Number(session.tiet_bat_dau);
                const end = Number(session.tiet_ket_thuc);
                return days.some(item => item.value === day)
                    && Number.isInteger(start)
                    && Number.isInteger(end)
                    && start >= 1
                    && end >= start
                    && end <= 12;
            });

            if (scheduleClassCount) {
                scheduleClassCount.textContent = `${classes.length} lớp`;
            }
            if (scheduleEmpty) {
                scheduleEmpty.hidden = sessions.length > 0;
                scheduleEmpty.textContent = classes.length === 0
                    ? 'Chưa có học phần nào được xác nhận đăng ký.'
                    : 'Các học phần đã xác nhận chưa có thông tin lịch học hợp lệ.';
            }
            scheduleGrid.replaceChildren();

            days.forEach((day, index) => {
                const heading = document.createElement('div');
                heading.className = `schedule-day-heading${day.value === 8 ? ' is-sunday' : ''}`;
                heading.setAttribute('role', 'columnheader');
                heading.style.gridColumn = String(index + 2);
                heading.style.gridRow = '1';
                heading.textContent = day.label;
                scheduleGrid.append(heading);
            });

            for (let period = 1; period <= 12; period += 1) {
                const label = document.createElement('div');
                label.className = 'schedule-period-label';
                label.setAttribute('role', 'rowheader');
                label.style.gridColumn = '1';
                label.style.gridRow = String(period + 1);
                label.textContent = `Tiết ${period}`;
                scheduleGrid.append(label);

                days.forEach((day, index) => {
                    const slot = document.createElement('div');
                    slot.className = `schedule-slot${day.value === 8 ? ' is-sunday' : ''}`;
                    slot.setAttribute('role', 'gridcell');
                    slot.style.gridColumn = String(index + 2);
                    slot.style.gridRow = String(period + 1);
                    scheduleGrid.append(slot);
                });
            }

            sessions.forEach(({ course, session, courseIndex }) => {
                const dayValue = Number(session.thu) === 1 ? 8 : Number(session.thu);
                const dayIndex = days.findIndex(day => day.value === dayValue);
                const start = Number(session.tiet_bat_dau);
                const end = Number(session.tiet_ket_thuc);
                const event = document.createElement('article');
                event.className = `schedule-event schedule-event--${colors[courseIndex % colors.length]}`;
                event.setAttribute('role', 'gridcell');
                event.setAttribute(
                    'aria-label',
                    `${f.tenMon(course)}, ${days[dayIndex].label}, tiết ${start} đến ${end}, phòng ${session.phong_hoc || 'chưa có'}`
                );
                event.style.gridColumn = String(dayIndex + 2);
                event.style.gridRow = `${start + 1} / span ${end - start + 1}`;

                const title = document.createElement('strong');
                title.className = 'schedule-event-title';
                title.textContent = f.tenMon(course);
                const code = document.createElement('span');
                code.className = 'schedule-event-code';
                code.textContent = f.maLop(course);
                const detail = document.createElement('span');
                detail.className = 'schedule-event-detail';
                detail.textContent = `Tiết ${start}-${end}${session.phong_hoc ? ` · ${session.phong_hoc}` : ''}`;
                event.append(title, code, detail);
                scheduleGrid.append(event);
            });
        }

        function renderDepartmentTabs() {
            if (!departmentTabs) return;
            const departments = [...new Set(availableClasses.map(c => f.maKhoa(c)).filter(k => k !== '—'))]
                .sort((a, b) => a.localeCompare(b, 'vi'));
            if (activeDepartment !== 'ALL' && !departments.includes(activeDepartment)) {
                activeDepartment = 'ALL';
            }

            const tabs = [{ code: 'ALL', name: 'Tất cả', count: availableClasses.length }]
                .concat(departments.map(code => ({
                    code,
                    name: departmentNames[code] || code,
                    count: availableClasses.filter(c => f.maKhoa(c) === code).length,
                })));

            departmentTabs.innerHTML = tabs.map(tab => `
                <button class="department-tab ${activeDepartment === tab.code ? 'active' : ''}"
                    type="button" role="tab" aria-selected="${activeDepartment === tab.code}"
                    data-department="${tab.code}">
                    ${tab.name} <span>(${tab.count})</span>
                </button>
            `).join('');
        }

        function renderOpenClasses(registeredSet) {
            if (!openClassesTbody) return;
            const classes = activeDepartment === 'ALL'
                ? availableClasses
                : availableClasses.filter(c => f.maKhoa(c) === activeDepartment);
            if (classes.length === 0) {
                openClassesTbody.innerHTML =
                    `<tr><td colspan="8" class="empty-cell">Khoa này hiện không có lớp học phần đang mở.</td></tr>`;
                return;
            }

            openClassesTbody.innerHTML = classes.map(c => {
                const maLop = f.maLop(c);
                const isRegistered = registeredSet.has(maLop);
                const isFull = f.siSoDa(c) >= f.siSoToiDa(c) && f.siSoToiDa(c) > 0;
                return `
                    <tr>
                        <td><b>${maLop}</b></td>
                        <td>${f.tenMon(c)}</td>
                        <td><span class="badge badge-role">${f.maKhoa(c)}</span></td>
                        <td>${formatLichHoc(c)}</td>
                        <td>${formatPhongHoc(c)}</td>
                        <td>${f.gv(c)}</td>
                        <td><span class="badge ${isFull ? 'badge-locked' : 'badge-active'}">${f.siSoDa(c)}/${f.siSoToiDa(c)}</span></td>
                        <td>
                            ${isRegistered
                        ? '<span class="registered-label">✓ Đã đăng ký</span>'
                        : `<button class="btn btn-primary btn-register-class" data-malop="${maLop}" ${isFull ? 'disabled' : ''}>
                                ${isFull ? 'Hết chỗ' : 'Đăng ký'}
                            </button>`}
                        </td>
                    </tr>
                `;
            }).join('');
        }

        function showAlert(msg, isError = false) {
            if (!alertBox) return;
            alertBox.style.display = 'block';
            alertBox.textContent = msg;
            alertBox.style.backgroundColor = isError ? 'var(--danger-bg)' : 'var(--success-bg)';
            alertBox.style.color = isError ? 'var(--danger)' : 'var(--success)';
            alertBox.style.border = `1px solid ${isError ? 'var(--danger)' : 'var(--success)'}`;
            setTimeout(() => { alertBox.style.display = 'none'; }, 6000);
        }

        async function loadRegistrationData() {
            try {
                if (periodBadge) {
                    const periodRes = await fetch('/api/registration/periods');
                    if (periodRes.ok) {
                        const periods = await periodRes.json();
                        const active = periods.find(p => p.trang_thai === 'DANG_MO') || periods[0];
                        if (active) {
                            periodBadge.innerHTML =
                                `<span class="badge badge-active">Đợt: ${active.hoc_ky} (${active.nam_hoc})</span>`;
                        }
                    }
                }

                if (myClassesTbody || editableClassesTbody || openClassesTbody) {
                    const myRes = await fetch('/api/registration/my-classes');
                    if (myRes.ok) {
                        const myClasses = await myRes.json();
                        registeredClassSet = new Set(myClasses.map(f.maLop));
                        const confirmedClasses = myClasses.filter(c => c.trang_thai === 'CONFIRMED');
                        renderSchedule(confirmedClasses);
                        const pendingCount = myClasses.filter(c => c.trang_thai === 'PENDING').length;
                        if (btnConfirmAll) btnConfirmAll.disabled = pendingCount === 0;

                        if (registeredCountBadge) {
                            registeredCountBadge.textContent = `${myClasses.length} lớp`;
                        }
                        const classesTableBody = editableClassesTbody || myClassesTbody;
                        if (classesTableBody) {
                            const canEditRegistrations = Boolean(editableClassesTbody);
                            const visibleClasses = canEditRegistrations
                                ? myClasses
                                : confirmedClasses;
                            const columnCount = canEditRegistrations ? 8 : 6;
                            classesTableBody.innerHTML = visibleClasses.length === 0
                                ? `<tr><td colspan="${columnCount}" class="empty-cell">Bạn chưa đăng ký lớp học phần nào.</td></tr>`
                                : visibleClasses.map(c => `
                                    <tr>
                                        <td><b>${f.maLop(c)}</b></td>
                                        <td>${f.tenMon(c)}</td>
                                        <td><span class="badge badge-role">${f.soTC(c)} TC</span></td>
                                        <td>${formatLichHoc(c)}</td>
                                        <td>${formatPhongHoc(c)}</td>
                                        <td>${f.gv(c)}</td>
                                        ${canEditRegistrations
                                            ? `<td><span class="badge ${c.trang_thai === 'PENDING' ? 'badge-locked' : 'badge-active'}">
                                                    ${c.trang_thai === 'PENDING' ? 'Đang giữ chỗ' : 'Đã đăng ký'}
                                                </span></td>
                                               <td><button class="btn btn-danger btn-cancel-reg" data-malop="${f.maLop(c)}">Hủy lớp</button></td>`
                                            : ''}
                                    </tr>
                                `).join('');
                        }
                    }
                }

                if (openClassesTbody) {
                    const openRes = await fetch('/api/registration/classes');
                    if (openRes.ok) {
                        availableClasses = await openRes.json();
                        renderDepartmentTabs();
                        renderOpenClasses(registeredClassSet);
                    }
                }
            } catch (err) {
                console.error('[Registration UI Error]', err);
                showAlert('Không thể tải dữ liệu đăng ký. Vui lòng thử tải lại.', true);
            }
        }

        if (editableClassesTbody) {
            editableClassesTbody.addEventListener('click', async (event) => {
                const button = event.target.closest('.btn-cancel-reg');
                if (!button) return;
                const maLop = button.getAttribute('data-malop');
                if (!confirm(`Bạn có chắc muốn hủy đăng ký lớp ${maLop}?`)) return;
                try {
                    const response = await fetch('/api/registration/cancel', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ma_lop: maLop })
                    });
                    const result = await response.json();
                    if (response.ok) {
                        showAlert(result.message || 'Hủy lớp thành công!');
                        loadRegistrationData();
                    } else {
                        showAlert(result.error || 'Lỗi khi hủy lớp.', true);
                    }
                } catch {
                    showAlert('Lỗi kết nối tới server.', true);
                }
            });
        }

        if (btnConfirmAll) {
            btnConfirmAll.addEventListener('click', async () => {
                if (!confirm('Xác nhận đăng ký tất cả học phần đang giữ chỗ?')) return;
                btnConfirmAll.disabled = true;
                try {
                    const response = await fetch('/api/registration/confirm-all', { method: 'POST' });
                    const result = await response.json();
                    if (response.ok) {
                        showAlert(result.message || 'Đã đăng ký tất cả học phần đang giữ chỗ.');
                    } else {
                        showAlert(result.error || 'Không thể xác nhận các học phần đang giữ.', true);
                    }
                    await loadRegistrationData();
                } catch {
                    showAlert('Lỗi kết nối tới server.', true);
                    await loadRegistrationData();
                }
            });
        }

        if (openClassesTbody) {
            openClassesTbody.addEventListener('click', async (event) => {
                const button = event.target.closest('.btn-register-class');
                if (!button) return;
                const maLop = button.getAttribute('data-malop');
                try {
                    const response = await fetch('/api/registration/register', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ma_lop: maLop })
                    });
                    const result = await response.json();
                    if (response.ok) {
                        showAlert(result.message || 'Đăng ký thành công!');
                        loadRegistrationData();
                    } else {
                        showAlert(result.error || 'Lỗi khi đăng ký.', true);
                    }
                } catch {
                    showAlert('Lỗi kết nối tới server.', true);
                }
            });
        }

        if (departmentTabs) {
            departmentTabs.addEventListener('click', event => {
                const tab = event.target.closest('.department-tab');
                if (!tab) return;
                activeDepartment = tab.getAttribute('data-department');
                renderDepartmentTabs();
                renderOpenClasses(registeredClassSet);
            });
        }

        if (btnRefresh) {
            btnRefresh.addEventListener('click', () => {
                loadRegistrationData();
                showAlert('Đã làm mới dữ liệu lớp học phần.');
            });
        }

        loadRegistrationData();
    }

    const btnLogout = document.getElementById('btnLogout');
    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            try { await fetch('/api/logout', { method: 'POST' }); }
            finally { window.location.href = '/login.html'; }
        });
    }
});
