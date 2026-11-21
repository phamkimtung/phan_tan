// frontend/js/authClient.js
// ------------------------------------------------------------------
// Phiên đăng nhập THEO TAB.
//
// Cookie `connect.sid` dùng chung cho cả trình duyệt nên 2 tab đăng nhập 2
// tài khoản sẽ ghi đè nhau. Module này lưu token riêng của từng tab trong
// `sessionStorage` và gắn vào header `Authorization` cho mọi request API.
//
// sessionStorage có phạm vi theo tab: tab A đăng nhập sv001, tab B đăng nhập
// sv002 thì mỗi tab giữ token của riêng mình.
// ------------------------------------------------------------------
(function initAuthClient(global) {
    'use strict';

    const TOKEN_KEY = 'xlink.authToken';
    const LOGIN_URL = '/login.html';
    let redirecting = false;

    function getToken() {
        try {
            return global.sessionStorage.getItem(TOKEN_KEY);
        } catch {
            return null;
        }
    }

    function setToken(token) {
        if (!token) return clearToken();
        try {
            global.sessionStorage.setItem(TOKEN_KEY, token);
        } catch {
            // Trình duyệt chặn sessionStorage: vẫn còn cookie session dự phòng.
        }
        return token;
    }

    function clearToken() {
        try {
            global.sessionStorage.removeItem(TOKEN_KEY);
        } catch {
            // Bỏ qua.
        }
    }

    function isLoginPage() {
        return global.location.pathname.endsWith('/login.html')
            || global.location.pathname === '/login';
    }

    function redirectToLogin(reason) {
        if (redirecting || isLoginPage()) return;
        redirecting = true;
        const suffix = reason ? `?reason=${encodeURIComponent(reason)}` : '';
        global.location.href = `${LOGIN_URL}${suffix}`;
    }

    function buildHeaders(extra) {
        const headers = new global.Headers(extra || {});
        const token = getToken();
        if (token && !headers.has('Authorization')) {
            headers.set('Authorization', `Bearer ${token}`);
        }
        return headers;
    }

    /**
     * fetch có gắn token của tab hiện tại.
     * Token hết hạn/không hợp lệ -> xóa token và đưa tab này về trang đăng nhập.
     */
    async function authFetch(input, init) {
        const options = Object.assign({}, init || {});
        options.headers = buildHeaders(options.headers);

        const response = await global.fetch(input, options);
        if (response.status === 401) {
            clearToken();
            redirectToLogin('session-expired');
        }
        return response;
    }

    global.XLinkAuth = {
        TOKEN_KEY,
        getToken,
        setToken,
        clearToken,
        authFetch,
        buildHeaders,
        redirectToLogin,
    };
})(window);
