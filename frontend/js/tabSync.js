// frontend/js/tabSync.js
// ------------------------------------------------------------------
// Đồng bộ nhẹ giữa các tab của CÙNG một trình duyệt.
//
// Vì sao cần:
//   - 2 tab của CÙNG một tài khoản giữ một bản dữ liệu riêng (danh sách lớp,
//     sĩ số, trạng thái đăng ký). Tab A đăng ký xong thì tab B vẫn hiển thị
//     dữ liệu cũ.
//   - Nếu cả 2 tab cùng bấm thao tác, người dùng dễ gặp lỗi khó hiểu.
//
// Lưu ý: mỗi tab có token phiên riêng (xem authClient.js), nên 2 tab đăng nhập
// 2 sinh viên khác nhau không dùng chung danh tính. Thông báo broadcast có kèm
// maSv để tab của sinh viên khác bỏ qua.
//
// Lưu ý: đây chỉ là lớp HỖ TRỢ UX. Tính đúng đắn dữ liệu vẫn do server
// bảo đảm (khóa theo tài khoản ở Gateway + Redis + transaction DB).
// ------------------------------------------------------------------
(function initTabSync(global) {
    'use strict';

    const TAB_ID_KEY = 'xlink.tabId';
    const CHANNEL_NAME = 'xlink.registration';
    const ACTION_PREFIX = 'xlink.action.';

    function createId() {
        if (global.crypto && typeof global.crypto.randomUUID === 'function') {
            return global.crypto.randomUUID();
        }
        return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    }

    let tabId = null;
    try {
        tabId = global.sessionStorage.getItem(TAB_ID_KEY);
        if (!tabId) {
            tabId = createId();
            global.sessionStorage.setItem(TAB_ID_KEY, tabId);
        }
    } catch {
        // Trình duyệt chặn sessionStorage: vẫn chạy với id tạm.
        tabId = createId();
    }

    const listeners = new Set();
    let channel = null;

    function emit(message, remote) {
        listeners.forEach(listener => {
            try {
                listener(message, remote);
            } catch (err) {
                console.error('[TabSync] listener lỗi:', err);
            }
        });
    }

    if (typeof global.BroadcastChannel === 'function') {
        try {
            channel = new global.BroadcastChannel(CHANNEL_NAME);
            channel.addEventListener('message', event => {
                const message = event.data;
                if (!message || message.tabId === tabId) return;
                emit(message, true);
            });
        } catch {
            channel = null;
        }
    }

    // Dự phòng cho trình duyệt không có BroadcastChannel.
    global.addEventListener('storage', event => {
        if (event.key !== CHANNEL_NAME || !event.newValue) return;
        try {
            const message = JSON.parse(event.newValue);
            if (message && message.tabId !== tabId) emit(message, true);
        } catch {
            // Bỏ qua message hỏng.
        }
    });

    function broadcast(type, payload) {
        const message = {
            type,
            payload: payload || {},
            tabId,
            at: Date.now(),
        };

        if (channel) {
            channel.postMessage(message);
            return message;
        }

        try {
            global.localStorage.setItem(CHANNEL_NAME, JSON.stringify(message));
            global.localStorage.removeItem(CHANNEL_NAME);
        } catch {
            // Không broadcast được: không ảnh hưởng chức năng chính.
        }
        return message;
    }

    function subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    // Khóa thao tác giữa các tab (best-effort). Server vẫn là chốt chặn cuối.
    function acquireActionLock(name, ttlMs) {
        const key = ACTION_PREFIX + name;
        const now = Date.now();
        const ttl = Math.max(1000, Number(ttlMs) || 5000);

        try {
            const raw = global.localStorage.getItem(key);
            if (raw) {
                const current = JSON.parse(raw);
                if (current && current.expiresAt > now && current.tabId !== tabId) {
                    return false;
                }
            }

            global.localStorage.setItem(key, JSON.stringify({
                tabId,
                expiresAt: now + ttl,
            }));

            // Đọc lại để giảm xác suất hai tab cùng thắng khi bấm đồng thời.
            const verify = JSON.parse(global.localStorage.getItem(key) || '{}');
            return verify.tabId === tabId;
        } catch {
            // Không dùng được localStorage: cho phép chạy, server sẽ tự bảo vệ.
            return true;
        }
    }

    function releaseActionLock(name) {
        const key = ACTION_PREFIX + name;
        try {
            const raw = global.localStorage.getItem(key);
            if (raw && JSON.parse(raw).tabId === tabId) {
                global.localStorage.removeItem(key);
            }
        } catch {
            // Bỏ qua.
        }
    }

    // Gọi fn khi tab được nhìn thấy lại (chuyển tab, quay lại cửa sổ).
    function onVisible(fn, minIntervalMs) {
        let lastRun = 0;
        const interval = Math.max(0, Number(minIntervalMs) || 1000);

        const run = () => {
            if (global.document.hidden) return;
            const now = Date.now();
            if (now - lastRun < interval) return;
            lastRun = now;
            try {
                fn();
            } catch (err) {
                console.error('[TabSync] onVisible lỗi:', err);
            }
        };

        global.document.addEventListener('visibilitychange', run);
        global.addEventListener('focus', run);
        return run;
    }

    global.XLinkTabSync = {
        tabId,
        broadcast,
        subscribe,
        acquireActionLock,
        releaseActionLock,
        onVisible,
    };
})(window);
