// frontend/js/dashboard.js
document.addEventListener('DOMContentLoaded', async () => {

    // ==================== HELPERS ====================
    function formatDate(val) {
        if (!val) return '—';
        return new Date(val).toLocaleString('vi-VN');
    }

    // Đọc field an toàn — chấp nhận cả tên DB (ma_lop) và tên cũ (ma_lhp)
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

    function formatPhongHoc(c) {
        if (Array.isArray(c.lich_hoc) && c.lich_hoc.length) {
            const rooms = [...new Set(c.lich_hoc.map(l => l.phong_hoc).filter(Boolean))];
            if (rooms.length) return rooms.join(', ');
        }
        return c.phong_hoc || '—';
    }

    // ==================== 1. LẤY THÔNG TIN USER ====================
    try {
        const res = await fetch('/api/me');
        if (!res.ok) { window.location.href = '/login.html'; return; }
        const me = await res.json();

        document.getElementById('who').textContent =
            me.ho_ten ? `${me.ho_ten} (${me.username})` : me.username;

        const infoCard = document.getElementById('userInfoCard');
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

        // ==================== 2. ADMIN ====================
        if (me.vai_tro === 'ADMIN') {
            document.getElementById('adminBox').style.display = 'block';
            const adminRes = await fetch('/api/accounts');
            if (adminRes.ok) {
                const list = await adminRes.json();
                document.getElementById('accountTableBody').innerHTML = list.map(r => `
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

        // ==================== 3. SINH VIÊN ====================
        if (me.ma_sv) {
            const regBox = document.getElementById('studentRegistrationBox');
            if (regBox) regBox.style.display = 'block';
            initRegistrationUI(me);
        }
    } catch (err) {
        console.error(err);
        window.location.href = '/login.html';
    }

    // ==================== LOGIC ĐĂNG KÝ HỌC PHẦN ====================
    function initRegistrationUI(currentUser) {
        const alertBox = document.getElementById('registrationAlert');
        const periodBadge = document.getElementById('registrationPeriodBadge');
        const myClassesTbody = document.getElementById('myClassesTableBody');
        const openClassesTbody = document.getElementById('openClassesTableBody');
        const registeredCountBadge = document.getElementById('registeredCountBadge');
        const btnRefresh = document.getElementById('btnRefreshClasses');

        function showAlert(msg, isError = false) {
            alertBox.style.display = 'block';
            alertBox.textContent = msg;
            alertBox.style.backgroundColor = isError ? 'var(--danger-bg)' : 'var(--success-bg)';
            alertBox.style.color = isError ? 'var(--danger)' : 'var(--success)';
            alertBox.style.border = `1px solid ${isError ? 'var(--danger)' : 'var(--success)'}`;
            setTimeout(() => { alertBox.style.display = 'none'; }, 6000);
        }

        async function loadRegistrationData() {
            try {
                // --- Đợt đăng ký ---
                const periodRes = await fetch('/api/registration/periods');
                if (periodRes.ok) {
                    const periods = await periodRes.json();
                    const active = periods.find(p => p.trang_thai === 'DANG_MO') || periods[0];
                    if (active) {
                        periodBadge.innerHTML =
                            `<span class="badge badge-active">Đợt: ${active.hoc_ky} (${active.nam_hoc})</span>`;
                    }
                }

                // --- Lớp SV đã đăng ký ---
                const myRes = await fetch('/api/registration/my-classes');
                const registeredSet = new Set();
                if (myRes.ok) {
                    const myClasses = await myRes.json();
                    registeredCountBadge.textContent = `${myClasses.length} lớp`;

                    if (myClasses.length === 0) {
                        myClassesTbody.innerHTML = `<tr><td colspan="7"
                            style="text-align:center; color:var(--text-muted); padding:16px;">
                            Bạn chưa đăng ký lớp học phần nào.</td></tr>`;
                    } else {
                        myClasses.forEach(c => registeredSet.add(f.maLop(c)));
                        myClassesTbody.innerHTML = myClasses.map(c => `
                            <tr>
                                <td><b>${f.maLop(c)}</b></td>
                                <td>${f.tenMon(c)}</td>
                                <td><span class="badge badge-role">${f.soTC(c)} TC</span></td>
                                <td>${formatLichHoc(c)}</td>
                                <td>${formatPhongHoc(c)}</td>
                                <td>${f.gv(c)}</td>
                                <td>
                                    <button class="btn btn-danger btn-cancel-reg"
                                        data-malop="${f.maLop(c)}"
                                        style="padding:4px 10px; font-size:12px;">Hủy lớp</button>
                                </td>
                            </tr>
                        `).join('');

                        document.querySelectorAll('.btn-cancel-reg').forEach(btn => {
                            btn.addEventListener('click', async (e) => {
                                const lhp = e.target.getAttribute('data-malop');
                                if (!confirm(`Bạn có chắc muốn hủy đăng ký lớp ${lhp}?`)) return;
                                try {
                                    const cancelRes = await fetch('/api/registration/cancel', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ ma_lop: lhp })
                                    });
                                    const result = await cancelRes.json();
                                    if (cancelRes.ok) {
                                        showAlert(result.message || 'Hủy lớp thành công!');
                                        loadRegistrationData();
                                    } else {
                                        showAlert(result.error || 'Lỗi khi hủy lớp.', true);
                                    }
                                } catch {
                                    showAlert('Lỗi kết nối tới server.', true);
                                }
                            });
                        });
                    }
                }

                // --- Lớp đang mở ---
                const openRes = await fetch('/api/registration/classes');
                if (openRes.ok) {
                    const classes = await openRes.json();
                    if (classes.length === 0) {
                        openClassesTbody.innerHTML = `<tr><td colspan="8"
                            style="text-align:center; color:var(--text-muted);">
                            Không có lớp học phần nào đang mở.</td></tr>`;
                    } else {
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
                                    <td>
                                        <span class="badge ${isFull ? 'badge-locked' : 'badge-active'}">
                                            ${f.siSoDa(c)}/${f.siSoToiDa(c)}
                                        </span>
                                    </td>
                                    <td>
                                        ${isRegistered
                                    ? `<span style="color:var(--success); font-weight:600; font-size:13px;">✓ Đã đăng ký</span>`
                                    : `<button class="btn btn-primary btn-register-class"
                                                    data-malop="${maLop}"
                                                    ${isFull ? 'disabled' : ''}
                                                    style="padding:4px 12px; font-size:12px;${isFull ? 'opacity:.5;cursor:not-allowed;' : ''}">
                                                    ${isFull ? 'Hết chỗ' : 'Đăng ký'}
                                                </button>`
                                }
                                    </td>
                                </tr>
                            `;
                        }).join('');

                        document.querySelectorAll('.btn-register-class').forEach(btn => {
                            btn.addEventListener('click', async (e) => {
                                const lhp = e.target.getAttribute('data-malop');
                                try {
                                    const regRes = await fetch('/api/registration/register', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ ma_lop: lhp })
                                    });
                                    const result = await regRes.json();
                                    if (regRes.ok) {
                                        showAlert(result.message || 'Đăng ký thành công!');
                                        loadRegistrationData();
                                    } else {
                                        showAlert(result.error || 'Lỗi khi đăng ký.', true);
                                    }
                                } catch {
                                    showAlert('Lỗi kết nối tới server.', true);
                                }
                            });
                        });
                    }
                }
            } catch (err) {
                console.error('[Registration UI Error]', err);
            }
        }

        if (btnRefresh) {
            btnRefresh.addEventListener('click', () => {
                loadRegistrationData();
                showAlert('Đã làm mới dữ liệu lớp học phần.');
            });
        }

        loadRegistrationData();
    }

    // ==================== 4. ĐĂNG XUẤT ====================
    const btnLogout = document.getElementById('btnLogout');
    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            try { await fetch('/api/logout', { method: 'POST' }); }
            finally { window.location.href = '/login.html'; }
        });
    }
});