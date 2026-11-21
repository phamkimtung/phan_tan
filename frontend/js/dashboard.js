// frontend/js/dashboard.js
document.addEventListener('DOMContentLoaded', async () => {
    // Đồng bộ giữa các tab của cùng trình duyệt (xem frontend/js/tabSync.js).
    const tabSync = window.XLinkTabSync;

    // Mọi request API gửi kèm token của TAB hiện tại. Nhờ vậy 2 tab đăng nhập
    // 2 sinh viên khác nhau vẫn giữ đúng danh tính (xem js/authClient.js).
    const authFetch = window.XLinkAuth
        ? window.XLinkAuth.authFetch
        : (...args) => window.fetch(...args);

    const redirectToLogin = (reason) => {
        const suffix = reason ? `?reason=${encodeURIComponent(reason)}` : '';
        window.location.href = `/login.html${suffix}`;
    };
    const needsLogin = (response) => {
        if (response.status !== 401) return false;
        redirectToLogin('session-expired');
        return true;
    };

    function formatDate(val) {
        return val ? new Date(val).toLocaleString('vi-VN') : '—';
    }

    const f = {
        maLop: c => c.ma_lop ?? c.ma_lhp ?? '?',
        maMon: c => c.ma_mon ?? null,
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

    // Hiển thị thời gian còn lại của hold PENDING. Node trả `giay_con_lai`
    // đã tính sẵn theo đồng hồ DB nên không lệch múi giờ trình duyệt.
    function formatHoldRemaining(c) {
        if (!c || c.trang_thai !== 'PENDING') return '';
        const seconds = Number(c.giay_con_lai);
        if (!Number.isFinite(seconds)) return '';
        const safe = Math.max(0, Math.floor(seconds));
        const minutes = Math.floor(safe / 60);
        const rest = safe % 60;
        return ` · còn ${minutes}:${String(rest).padStart(2, '0')}`;
    }

    try {
        const res = await authFetch('/api/me');
        if (!res.ok) {
            window.location.href = '/login.html';
            return;
        }
        const me = await res.json();

        const who = document.getElementById('who');
        if (who) who.textContent = me.ho_ten ? `${me.ho_ten} (${me.username})` : me.username;
        const avatar = document.querySelector('.avatar');
        if (avatar) avatar.textContent = me.vai_tro === 'GIANG_VIEN' ? 'GV' : 'SV';
        if (me.vai_tro === 'GIANG_VIEN') {
            const navCaption = document.getElementById('navCaption');
            const pageEyebrow = document.getElementById('pageEyebrow');
            const pageTitle = document.getElementById('pageTitle');
            const pageDescription = document.getElementById('pageDescription');
            if (navCaption) navCaption.textContent = 'CỔNG THÔNG TIN GIẢNG VIÊN';
            if (pageEyebrow) pageEyebrow.textContent = 'CỔNG GIẢNG VIÊN';
            if (pageTitle) pageTitle.textContent = 'Bảng điều khiển giảng viên';
            if (pageDescription) pageDescription.textContent = 'Nhập điểm và theo dõi kết quả học tập của sinh viên.';
        }
        if (!me.ma_sv) {
            document.querySelectorAll('.side-nav a[href="/registration.html"], .side-nav a[href="/schedule.html"]')
                .forEach(link => { link.hidden = true; });
        }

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
            const adminRes = await authFetch('/api/accounts');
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
            initRegistrationUI(me.ma_sv);
        }
        if (me.vai_tro === 'GIANG_VIEN') {
            const lecturerPanel = document.getElementById('lecturerGradesPanel');
            if (lecturerPanel) {
                lecturerPanel.hidden = false;
                initLecturerGrades();
            }
        }
    } catch (err) {
        console.error(err);
        window.location.href = '/login.html';
    }

    function initLecturerGrades() {
        const panel = document.getElementById('lecturerGradesPanel');
        const studentsTableBody = document.getElementById('gradesTableBody');
        const coursesTableBody = document.getElementById('gradeCoursesTableBody');
        const alertBox = document.getElementById('gradesAlert');
        const refreshButton = document.getElementById('btnRefreshGrades');
        const coursesModal = document.getElementById('gradeCoursesModal');
        const coursesHint = document.getElementById('gradeCoursesHint');
        const selectedStudentLabel = document.getElementById('selectedGradeStudent');
        const closeModalButton = document.getElementById('btnCloseGradeModal');
        if (!panel || !studentsTableBody || !coursesTableBody || !alertBox
            || !coursesModal || !coursesHint || !selectedStudentLabel) return;

        let selectedStudent = null;
        let selectedStudentName = '';

        function escapeHtml(value) {
            return String(value ?? '').replace(/[&<>"']/g, character => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;',
            })[character]);
        }

        function showGradeAlert(message, isError = false) {
            alertBox.hidden = false;
            alertBox.textContent = message;
            alertBox.style.backgroundColor = isError ? 'var(--danger-bg)' : 'var(--success-bg)';
            alertBox.style.color = isError ? 'var(--danger)' : 'var(--success)';
            alertBox.style.border = `1px solid ${isError ? 'var(--danger)' : 'var(--success)'}`;
        }

        async function loadStudents() {
            studentsTableBody.innerHTML = '<tr><td colspan="3" class="empty-cell">Đang tải danh sách sinh viên...</td></tr>';
            try {
                const response = await authFetch('/api/grades');
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Không thể tải danh sách sinh viên.');

                const students = [...new Map(
                    result.map(student => [student.ma_sv, student])
                ).values()];
                if (students.length === 0) {
                    studentsTableBody.innerHTML = '<tr><td colspan="3" class="empty-cell">Chưa có sinh viên xác nhận đăng ký lớp học phần.</td></tr>';
                    return;
                }

                studentsTableBody.innerHTML = students.map(student => `
                    <tr class="grade-student-row" data-ma-sv="${escapeHtml(student.ma_sv)}"
                        data-ho-ten="${escapeHtml(student.ho_ten || '')}" tabindex="0"
                        aria-label="Nhấp đúp để xem môn tiên quyết của ${escapeHtml(student.ho_ten || student.ma_sv)}">
                        <td><b>${escapeHtml(student.ma_sv)}</b></td>
                        <td>${escapeHtml(student.ho_ten || '—')}</td>
                        <td>${student.so_mon_tien_quyet}</td>
                    </tr>
                `).join('');
            } catch (err) {
                console.error('[Grades Students UI Error]', err);
                studentsTableBody.innerHTML = '<tr><td colspan="3" class="empty-cell">Không thể tải danh sách sinh viên.</td></tr>';
                showGradeAlert(err.message || 'Không thể tải danh sách sinh viên.', true);
            }
        }

        async function showStudentCourses(studentId, studentName) {
            selectedStudent = studentId;
            selectedStudentName = studentName;
            selectedStudentLabel.textContent = `${studentName} (${studentId})`;
            if (!coursesModal.open) coursesModal.showModal();
            coursesHint.style.color = 'var(--text-muted)';
            coursesHint.textContent = 'Đang tải các môn tiên quyết sinh viên đã xác nhận đăng ký...';
            coursesTableBody.innerHTML = '<tr><td colspan="5" class="empty-cell">Đang tải các môn tiên quyết...</td></tr>';
            try {
                const response = await authFetch(
                    `/api/grades/${encodeURIComponent(studentId)}/prerequisite-courses`
                );
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Không thể tải các môn tiên quyết.');

                if (result.length === 0) {
                    coursesHint.textContent = 'Không tìm thấy môn tiên quyết đang học đã xác nhận. Hãy kiểm tra sinh viên đã đăng ký lớp và môn học đã được khai báo trong dieu_kien_tien_quyet.';
                    coursesTableBody.innerHTML = '<tr><td colspan="5" class="empty-cell">Không có môn tiên quyết nào đủ điều kiện chấm điểm cho sinh viên này.</td></tr>';
                    return;
                }

                coursesHint.textContent = `Có ${result.length} lớp môn tiên quyết đang học.`;
                coursesTableBody.innerHTML = result.map(course => {
                    const status = course.ket_qua === 'DAT'
                        ? '<span class="badge badge-active">Đạt</span>'
                        : course.ket_qua === 'KHONG_DAT'
                            ? '<span class="badge badge-locked">Không đạt</span>'
                            : '<span class="badge badge-role">Chưa chấm</span>';
                    return `
                        <tr>
                            <td>
                                <b>${escapeHtml(course.ten_mon)} (${escapeHtml(course.ma_mon)})</b>
                                <div class="grade-prerequisite-hint">Tiên quyết cho: ${escapeHtml(course.cac_mon_yeu_cau)}</div>
                            </td>
                            <td>${escapeHtml(course.ma_lop)}</td>
                            <td>${escapeHtml(course.hoc_ky)} · ${escapeHtml(course.nam_hoc)}</td>
                            <td>
                                <form class="grade-form" data-ma-sv="${escapeHtml(course.ma_sv)}" data-ma-lop="${escapeHtml(course.ma_lop)}">
                                    <input aria-label="Điểm môn ${escapeHtml(course.ten_mon)} của sinh viên ${escapeHtml(course.ma_sv)}"
                                        name="diem_so" type="number" min="0" max="10" step="0.1"
                                        value="${course.diem_so == null ? '' : escapeHtml(course.diem_so)}" required>
                                    <button class="btn btn-primary" type="submit">Lưu</button>
                                </form>
                            </td>
                            <td>${status}</td>
                        </tr>
                    `;
                }).join('');
            } catch (err) {
                console.error('[Grade Courses UI Error]', err);
                coursesHint.textContent = err.message || 'Không tải được dữ liệu môn tiên quyết.';
                coursesHint.style.color = 'var(--danger)';
                coursesTableBody.innerHTML = '<tr><td colspan="5" class="empty-cell">Không thể tải các môn tiên quyết.</td></tr>';
            }
        }

        studentsTableBody.addEventListener('dblclick', event => {
            const row = event.target.closest('.grade-student-row');
            if (!row) return;
            showStudentCourses(row.dataset.maSv, row.dataset.hoTen || row.dataset.maSv);
        });

        studentsTableBody.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            const row = event.target.closest('.grade-student-row');
            if (!row) return;
            event.preventDefault();
            showStudentCourses(row.dataset.maSv, row.dataset.hoTen || row.dataset.maSv);
        });

        coursesTableBody.addEventListener('submit', async event => {
            const form = event.target.closest('.grade-form');
            if (!form) return;
            event.preventDefault();
            const input = form.querySelector('[name="diem_so"]');
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                const response = await authFetch('/api/grades', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        ma_sv: form.dataset.maSv,
                        ma_lop: form.dataset.maLop,
                        diem_so: input.value,
                    }),
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Không thể lưu điểm.');
                coursesHint.textContent = result.message || 'Đã lưu điểm.';
                await showStudentCourses(selectedStudent, selectedStudentName);
            } catch (err) {
                console.error('[Grades Save Error]', err);
                coursesHint.textContent = err.message || 'Lỗi kết nối khi lưu điểm.';
                coursesHint.style.color = 'var(--danger)';
            } finally {
                button.disabled = false;
            }
        });

        if (closeModalButton) {
            closeModalButton.addEventListener('click', () => coursesModal.close());
        }
        coursesModal.addEventListener('click', event => {
            if (event.target === coursesModal) coursesModal.close();
        });
        coursesModal.addEventListener('close', () => {
            selectedStudent = null;
            selectedStudentName = '';
        });
        if (refreshButton) {
            refreshButton.addEventListener('click', () => {
                if (selectedStudent) {
                    showStudentCourses(selectedStudent, selectedStudentName);
                } else {
                    loadStudents();
                }
            });
        }
        loadStudents();
    }

    function initRegistrationUI(maSv) {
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
        const classSearchInput = document.getElementById('classSearchInput');
        const classSearchClear = document.getElementById('btnClearClassSearch');
        const classSearchSummary = document.getElementById('classSearchSummary');
        let availableClasses = [];
        let activeDepartment = 'ALL';
        let classSearchQuery = '';
        let registeredClassSet = new Set();
        let lastDegradedNodes = '';
        let holdRefreshTimer = null;
        // Kết quả kiểm tra tiên quyết theo mã môn: { eligible, error, requirements }.
        let prerequisiteBySubject = new Map();

        // Node khoa đang sập/không phản hồi: Gateway trả dữ liệu từ các node
        // còn lại kèm header X-Degraded-Nodes. Chỉ báo một lần mỗi khi danh
        // sách node lỗi thay đổi để không spam người dùng.
        const degradedNodes = new Set();
        const collectDegraded = (response) => {
            const raw = response?.headers?.get('X-Degraded-Nodes');
            if (!raw) return;
            raw.split(',').map(item => item.trim()).filter(Boolean)
                .forEach(node => degradedNodes.add(node));
        };

        // Khóa thao tác giữa các tab của cùng tài khoản. Server vẫn là chốt
        // chặn cuối, nhưng khóa này tránh việc 2 tab cùng gửi request và
        // hiển thị lỗi khó hiểu cho người dùng.
        const actionLockName = `registration:${maSv || 'anonymous'}`;
        const notifyOtherTabs = (maLop) => {
            // Kèm maSv để tab của SINH VIÊN KHÁC bỏ qua thông báo này.
            if (tabSync) tabSync.broadcast('registration-changed', { maLop, maSv });
        };

        // Khi còn hold PENDING, tự làm mới định kỳ để hàng "Đang giữ chỗ"
        // biến mất đúng lúc hết hạn (server đã lọc hold quá hạn).
        const ensureHoldRefresh = (hasPending) => {
            if (hasPending && !holdRefreshTimer) {
                holdRefreshTimer = setInterval(() => {
                    if (!document.hidden) loadRegistrationData();
                }, 15000);
            } else if (!hasPending && holdRefreshTimer) {
                clearInterval(holdRefreshTimer);
                holdRefreshTimer = null;
            }
        };

        if (tabSync) {
            tabSync.subscribe(message => {
                if (message.type !== 'registration-changed') return;
                // Chỉ làm mới khi thông báo đến từ cùng một sinh viên.
                const affected = message.payload?.maSv;
                if (affected && maSv && affected !== maSv) return;
                showAlert('Dữ liệu vừa được cập nhật từ tab khác. Đang làm mới...');
                loadRegistrationData();
            });
            // Quay lại tab sau khi tab khác thao tác -> đọc lại dữ liệu mới.
            tabSync.onVisible(() => loadRegistrationData(), 2000);
        }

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

        function normalizeSearch(value) {
            return String(value ?? '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/đ/g, 'd')
                .replace(/Đ/g, 'D')
                .toLowerCase()
                .trim();
        }

        function searchTokens() {
            const normalized = normalizeSearch(classSearchQuery);
            return normalized ? normalized.split(/\s+/).filter(Boolean) : [];
        }

        // Tìm theo tên môn, mã môn hoặc mã lớp. Bỏ dấu tiếng Việt để gõ
        // "lap trinh" vẫn khớp "Lập trình".
        function matchesClassSearch(c, tokens) {
            if (tokens.length === 0) return true;
            const haystack = normalizeSearch([
                f.maLop(c),
                f.maMon(c),
                f.tenMon(c),
            ].filter(Boolean).join(' '));
            return tokens.every(token => haystack.includes(token));
        }

        function renderDepartmentTabs() {
            if (!departmentTabs) return;
            const departments = [...new Set(availableClasses.map(c => f.maKhoa(c)).filter(k => k !== '—'))]
                .sort((a, b) => a.localeCompare(b, 'vi'));
            if (activeDepartment !== 'ALL' && !departments.includes(activeDepartment)) {
                activeDepartment = 'ALL';
            }

            const tokens = searchTokens();
            const countFor = code => availableClasses.filter(c =>
                (code === 'ALL' || f.maKhoa(c) === code) && matchesClassSearch(c, tokens)
            ).length;

            const tabs = [{ code: 'ALL', name: 'Tất cả' }]
                .concat(departments.map(code => ({
                    code,
                    name: departmentNames[code] || code,
                })));

            departmentTabs.innerHTML = tabs.map(tab => `
                <button class="department-tab ${activeDepartment === tab.code ? 'active' : ''}"
                    type="button" role="tab" aria-selected="${activeDepartment === tab.code}"
                    data-department="${tab.code}">
                    ${tab.name} <span>(${countFor(tab.code)})</span>
                </button>
            `).join('');
        }

        function escapeText(value) {
            return String(value ?? '').replace(/[&<>"']/g, character => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;',
            })[character]);
        }

        function prerequisiteFor(c) {
            const maMon = f.maMon(c);
            return maMon ? prerequisiteBySubject.get(maMon) || null : null;
        }

        function describePrerequisiteRequirement(requirement) {
            const label = requirement.ma_mon || 'môn tiên quyết';
            if (requirement.loai === 'SONG_HANH') {
                return `${label} (học song hành cùng kỳ)`;
            }
            const score = requirement.diem_so ?? requirement.diem_cao_nhat;
            const scoreText = score == null
                ? 'chưa có điểm'
                : `hiện ${Number(score).toFixed(1)}`;
            return `${label} cần >= ${Number(requirement.diem_toi_thieu).toFixed(1)} (${scoreText})`;
        }

        // Hiển thị trạng thái tiên quyết của môn. Server vẫn kiểm tra lại khi
        // bấm đăng ký; đây chỉ là lớp giao diện để tránh thao tác chắc chắn lỗi.
        function renderPrerequisiteCell(c) {
            const prerequisite = prerequisiteFor(c);
            if (!prerequisite) return '<span class="prerequisite-none">—</span>';

            const requirements = Array.isArray(prerequisite.requirements)
                ? prerequisite.requirements
                : [];
            if (prerequisite.eligible) {
                const detail = requirements.map(describePrerequisiteRequirement).join('; ');
                return `<span class="badge badge-active" title="${escapeText(detail)}">Đủ ĐK</span>`;
            }

            const unmet = requirements.filter(requirement => !requirement.dat);
            const reason = (unmet.length ? unmet : requirements)
                .map(describePrerequisiteRequirement)
                .join('; ');
            return `<span class="badge badge-locked" title="${escapeText(reason)}">Thiếu ĐK</span>`
                + `<div class="prerequisite-reason">${escapeText(reason)}</div>`;
        }

        function renderOpenClasses(registeredSet) {
            if (!openClassesTbody) return;
            const tokens = searchTokens();
            const classes = availableClasses.filter(c =>
                (activeDepartment === 'ALL' || f.maKhoa(c) === activeDepartment)
                && matchesClassSearch(c, tokens)
            );

            if (classSearchSummary) {
                classSearchSummary.textContent = tokens.length > 0
                    ? `${classes.length} lớp phù hợp`
                    : '';
            }

            if (classes.length === 0) {
                const message = tokens.length > 0
                    ? `Không tìm thấy lớp phù hợp với “${classSearchQuery.trim()}”.`
                    : 'Khoa này hiện không có lớp học phần đang mở.';
                openClassesTbody.innerHTML =
                    `<tr><td colspan="9" class="empty-cell">${escapeText(message)}</td></tr>`;
                return;
            }

            openClassesTbody.innerHTML = classes.map(c => {
                const maLop = f.maLop(c);
                const isRegistered = registeredSet.has(maLop);
                const isFull = f.siSoDa(c) >= f.siSoToiDa(c) && f.siSoToiDa(c) > 0;
                const prerequisite = prerequisiteFor(c);
                const isBlockedByPrerequisite = Boolean(prerequisite && !prerequisite.eligible);
                const isDisabled = isFull || isBlockedByPrerequisite;
                return `
                    <tr>
                        <td><b>${maLop}</b></td>
                        <td>${f.tenMon(c)}</td>
                        <td><span class="badge badge-role">${f.maKhoa(c)}</span></td>
                        <td>${formatLichHoc(c)}</td>
                        <td>${formatPhongHoc(c)}</td>
                        <td>${f.gv(c)}</td>
                        <td><span class="badge ${isFull ? 'badge-locked' : 'badge-active'}">${f.siSoDa(c)}/${f.siSoToiDa(c)}</span></td>
                        <td>${renderPrerequisiteCell(c)}</td>
                        <td>
                            ${isRegistered
                        ? '<span class="registered-label">✓ Đã đăng ký</span>'
                        : `<button class="btn btn-primary btn-register-class" data-malop="${maLop}" ${isDisabled ? 'disabled' : ''}>
                                ${isBlockedByPrerequisite ? 'Thiếu ĐK' : isFull ? 'Hết chỗ' : 'Đăng ký'}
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
                    const periodRes = await authFetch('/api/registration/periods');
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
                    const myRes = await authFetch('/api/registration/my-classes');
                    collectDegraded(myRes);
                    if (myRes.ok) {
                        const myClasses = await myRes.json();
                        registeredClassSet = new Set(myClasses.map(f.maLop));
                        const confirmedClasses = myClasses.filter(c => c.trang_thai === 'CONFIRMED');
                        renderSchedule(confirmedClasses);
                        const pendingCount = myClasses.filter(c => c.trang_thai === 'PENDING').length;
                        if (btnConfirmAll) btnConfirmAll.disabled = pendingCount === 0;
                        ensureHoldRefresh(pendingCount > 0);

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
                                                    ${c.trang_thai === 'PENDING'
                                                        ? `Đang giữ chỗ${formatHoldRemaining(c)}`
                                                        : 'Đã đăng ký'}
                                                </span></td>
                                               <td><button class="btn btn-danger btn-cancel-reg" data-malop="${f.maLop(c)}">Hủy lớp</button></td>`
                                            : ''}
                                    </tr>
                                `).join('');
                        }
                    }
                }

                if (openClassesTbody) {
                    const openRes = await authFetch('/api/registration/classes');
                    collectDegraded(openRes);

                    // Tải trạng thái tiên quyết (best-effort). Nếu không tải
                    // được, UI không khoá nút — server vẫn là chốt chặn cuối
                    // và sẽ từ chối nếu sinh viên chưa đủ điều kiện.
                    try {
                        const prereqRes = await authFetch('/api/registration/prerequisites');
                        if (prereqRes.ok) {
                            const prereqData = await prereqRes.json();
                            prerequisiteBySubject = new Map(
                                Object.entries(prereqData.subjects || {})
                            );
                        } else {
                            prerequisiteBySubject = new Map();
                        }
                    } catch {
                        prerequisiteBySubject = new Map();
                    }

                    if (openRes.ok) {
                        availableClasses = await openRes.json();
                        renderDepartmentTabs();
                        renderOpenClasses(registeredClassSet);
                    }
                }

                const degradedSignature = Array.from(degradedNodes).sort().join(',');
                if (degradedSignature && degradedSignature !== lastDegradedNodes) {
                    showAlert(
                        `Node ${degradedSignature} đang tạm không phản hồi — dữ liệu có thể chưa đầy đủ. `
                        + 'Các node còn lại vẫn hoạt động bình thường.',
                        true,
                    );
                }
                lastDegradedNodes = degradedSignature;
                degradedNodes.clear();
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

                if (tabSync && !tabSync.acquireActionLock(actionLockName)) {
                    showAlert('Tab khác đang thao tác trên tài khoản này. Vui lòng chờ trong giây lát.', true);
                    return;
                }

                button.disabled = true;
                try {
                    const response = await authFetch('/api/registration/cancel', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ma_lop: maLop })
                    });
                    if (needsLogin(response)) return;
                    const result = await response.json();
                    if (response.ok) {
                        showAlert(result.message || 'Hủy lớp thành công!');
                        notifyOtherTabs(maLop);
                        await loadRegistrationData();
                    } else {
                        showAlert(result.error || 'Lỗi khi hủy lớp.', true);
                    }
                } catch {
                    showAlert('Lỗi kết nối tới server.', true);
                } finally {
                    button.disabled = false;
                    if (tabSync) tabSync.releaseActionLock(actionLockName);
                }
            });
        }

        if (btnConfirmAll) {
            btnConfirmAll.addEventListener('click', async () => {
                if (!confirm('Xác nhận đăng ký tất cả học phần đang giữ chỗ?')) return;

                if (tabSync && !tabSync.acquireActionLock(actionLockName)) {
                    showAlert('Tab khác đang thao tác trên tài khoản này. Vui lòng chờ trong giây lát.', true);
                    return;
                }

                btnConfirmAll.disabled = true;
                try {
                    const response = await authFetch('/api/registration/confirm-all', { method: 'POST' });
                    if (needsLogin(response)) return;
                    const result = await response.json();
                    if (response.ok) {
                        showAlert(result.message || 'Đã đăng ký tất cả học phần đang giữ chỗ.');
                        notifyOtherTabs();
                    } else {
                        showAlert(result.error || 'Không thể xác nhận các học phần đang giữ.', true);
                    }
                    await loadRegistrationData();
                } catch {
                    showAlert('Lỗi kết nối tới server.', true);
                    await loadRegistrationData();
                } finally {
                    if (tabSync) tabSync.releaseActionLock(actionLockName);
                }
            });
        }

        if (openClassesTbody) {
            openClassesTbody.addEventListener('click', async (event) => {
                const button = event.target.closest('.btn-register-class');
                if (!button) return;
                const maLop = button.getAttribute('data-malop');

                if (tabSync && !tabSync.acquireActionLock(actionLockName)) {
                    showAlert('Tab khác đang thao tác trên tài khoản này. Vui lòng chờ trong giây lát.', true);
                    return;
                }

                // Khi node quá tải, gateway trả 202 + statusUrl. Poll cho tới
                // khi worker xử lý xong rồi mới cập nhật lại danh sách lớp.
                const pollRegistrationRequest = async (statusUrl) => {
                    const deadline = Date.now() + 30000;
                    let latest = { status: 'TIMEOUT' };
                    while (Date.now() < deadline) {
                        await new Promise(resolve => setTimeout(resolve, 1000));
                        try {
                            const statusResponse = await fetch(statusUrl);
                            if (!statusResponse.ok) continue;
                            latest = await statusResponse.json();
                            if (['SUCCEEDED', 'FAILED'].includes(latest.status)) break;
                        } catch {
                            // Mạng chập chờn: vẫn thử lại đến hết thời gian chờ.
                        }
                    }
                    return latest;
                };

                button.disabled = true;
                try {
                    const response = await authFetch('/api/registration/register', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ma_lop: maLop })
                    });
                    if (needsLogin(response)) return;
                    const result = await response.json();
                    if (response.status === 202 && result.queued) {
                        showAlert(result.message || 'Yêu cầu đã được tiếp nhận, đang xử lý...');
                        if (result.statusUrl) {
                            const finalStatus = await pollRegistrationRequest(result.statusUrl);
                            if (finalStatus.status === 'SUCCEEDED') {
                                showAlert('Đăng ký thành công!');
                                notifyOtherTabs(maLop);
                            } else {
                                showAlert(
                                    finalStatus.message || 'Yêu cầu đang được xử lý. Vui lòng làm mới sau.',
                                    finalStatus.status !== 'TIMEOUT'
                                );
                            }
                        }
                        await loadRegistrationData();
                    } else if (response.ok) {
                        showAlert(result.message || 'Đăng ký thành công!');
                        notifyOtherTabs(maLop);
                        await loadRegistrationData();
                    } else {
                        showAlert(result.error || 'Lỗi khi đăng ký.', true);
                    }
                } catch {
                    showAlert('Lỗi kết nối tới server.', true);
                } finally {
                    button.disabled = false;
                    if (tabSync) tabSync.releaseActionLock(actionLockName);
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

        const applyClassSearch = () => {
            classSearchQuery = classSearchInput ? classSearchInput.value : '';
            if (classSearchClear) {
                classSearchClear.hidden = classSearchQuery.trim() === '';
            }
            renderDepartmentTabs();
            renderOpenClasses(registeredClassSet);
        };

        if (classSearchInput) {
            classSearchInput.addEventListener('input', applyClassSearch);
            classSearchInput.addEventListener('keydown', event => {
                if (event.key === 'Escape' && classSearchInput.value) {
                    classSearchInput.value = '';
                    applyClassSearch();
                }
            });
        }

        if (classSearchClear) {
            classSearchClear.addEventListener('click', () => {
                if (!classSearchInput) return;
                classSearchInput.value = '';
                classSearchInput.focus();
                applyClassSearch();
            });
        }

        loadRegistrationData();
    }

    const btnLogout = document.getElementById('btnLogout');
    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            try { await authFetch('/api/logout', { method: 'POST' }); }
            finally {
                // Chỉ kết thúc phiên của TAB này. Tab khác (có thể đang đăng
                // nhập sinh viên khác) giữ nguyên token riêng của nó.
                if (window.XLinkAuth) window.XLinkAuth.clearToken();
                window.location.href = '/login.html';
            }
        });
    }
});
