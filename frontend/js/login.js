// public/js/login.js
document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('loginForm');
    const alertBox = document.getElementById('alertBox');
    const btnSubmit = document.getElementById('btnSubmit');

    function showAlert(msg, isError = true) {
        alertBox.className = isError ? 'alert alert-danger' : 'alert alert-success';
        alertBox.textContent = msg;
        alertBox.style.display = 'block';
    }

    function hideAlert() {
        alertBox.style.display = 'none';
        alertBox.textContent = '';
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        hideAlert();

        const username = document.getElementById('username').value.trim();
        const password = document.getElementById('password').value;

        if (!username || !password) {
            showAlert('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.');
            return;
        }

        btnSubmit.disabled = true;
        btnSubmit.textContent = 'Đang xử lý...';

        try {
            const res = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password }),
            });

            const data = await res.json();

            if (!res.ok) {
                showAlert(data.error || 'Đăng nhập không thành công.');
                btnSubmit.disabled = false;
                btnSubmit.textContent = 'Đăng nhập';
                return;
            }

            showAlert('Đăng nhập thành công! Đang chuyển hướng...', false);
            // Lưu token riêng của TAB này (sessionStorage). Nhờ vậy tab khác
            // đăng nhập tài khoản khác không ghi đè phiên của tab hiện tại.
            if (window.XLinkAuth) {
                if (data.token) {
                    window.XLinkAuth.setToken(data.token);
                } else {
                    window.XLinkAuth.clearToken();
                }
            }
            setTimeout(() => {
                window.location.href = '/dashboard.html';
            }, 600);
        } catch (err) {
            showAlert('Không thể kết nối đến máy chủ. Vui lòng thử lại sau.');
            btnSubmit.disabled = false;
            btnSubmit.textContent = 'Đăng nhập';
        }
    });
});
