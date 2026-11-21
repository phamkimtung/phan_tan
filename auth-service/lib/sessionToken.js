// auth-service/lib/sessionToken.js
// ------------------------------------------------------------------
// Token phiên đăng nhập THEO TAB.
//
// Vì sao cần:
//   Cookie `connect.sid` của express-session là duy nhất cho cả trình duyệt.
//   Khi mở 2 tab và đăng nhập 2 tài khoản khác nhau, tab sau ghi đè cookie
//   của tab trước -> cả 2 tab cùng thấy một sinh viên.
//
// Cách làm:
//   - Server ký một token HMAC-SHA256 (không cần thư viện ngoài) chứa các
//     claim cần thiết và hạn dùng.
//   - Client lưu token trong `sessionStorage` (mỗi tab một bản riêng) và gửi
//     qua header `Authorization: Bearer <token>`.
//   - Server ưu tiên token; chỉ fallback cookie session khi request KHÔNG có
//     header Authorization.
//
// Token không chứa dữ liệu nhạy cảm (không có mật khẩu/hash) và không thể
// sửa nội dung nếu không biết SESSION_SECRET.
// ------------------------------------------------------------------
const crypto = require('crypto');

const DEFAULT_SECRET = 'phan_tan_default_session_secret_2026';
const TOKEN_TTL_SECONDS = Math.max(
    300,
    Number(process.env.AUTH_TOKEN_TTL_SEC || 24 * 60 * 60),
);

function getSecret() {
    return process.env.SESSION_SECRET || DEFAULT_SECRET;
}

function toBase64Url(value) {
    return Buffer.from(value).toString('base64url');
}

function fromBase64Url(value) {
    return Buffer.from(value, 'base64url').toString('utf8');
}

function signature(body) {
    return crypto
        .createHmac('sha256', getSecret())
        .update(body)
        .digest('base64url');
}

/**
 * Ký token cho người dùng vừa đăng nhập.
 * @param {{ma_tk:number, username:string, vai_tro:string, ma_sv?:string|null, ho_ten?:string|null}} user
 * @param {number} [ttlSeconds]
 */
function issueToken(user, ttlSeconds = TOKEN_TTL_SECONDS) {
    const now = Math.floor(Date.now() / 1000);
    const ttl = Math.max(60, Number(ttlSeconds) || TOKEN_TTL_SECONDS);
    const payload = {
        v: 1,
        jti: typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : crypto.randomBytes(16).toString('hex'),
        ma_tk: user.ma_tk ?? null,
        username: user.username ?? null,
        vai_tro: user.vai_tro ?? null,
        ma_sv: user.ma_sv ?? null,
        ho_ten: user.ho_ten ?? null,
        iat: now,
        exp: now + ttl,
    };

    const body = toBase64Url(JSON.stringify(payload));
    return {
        token: `${body}.${signature(body)}`,
        payload,
        expiresIn: ttl,
    };
}

/**
 * Xác thực token. Trả về payload nếu hợp lệ, null nếu sai/hết hạn.
 */
function verifyToken(token) {
    if (typeof token !== 'string' || token.length === 0 || token.length > 4096) {
        return null;
    }

    const parts = token.split('.');
    if (parts.length !== 2) return null;

    const [body, sig] = parts;
    if (!body || !sig) return null;

    const expected = signature(body);
    const actualBuffer = Buffer.from(sig);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length !== expectedBuffer.length) return null;
    if (!crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;

    let payload;
    try {
        payload = JSON.parse(fromBase64Url(body));
    } catch {
        return null;
    }

    if (!payload || typeof payload !== 'object') return null;
    if (!payload.ma_tk) return null;

    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(payload.exp) || payload.exp <= now) return null;

    return payload;
}

/**
 * Chỉ giữ các claim cần dùng, không đưa nguyên payload vào req.
 */
function userFromPayload(payload) {
    return {
        ma_tk: payload.ma_tk,
        username: payload.username,
        vai_tro: payload.vai_tro,
        ma_sv: payload.ma_sv,
        ho_ten: payload.ho_ten,
    };
}

module.exports = {
    TOKEN_TTL_SECONDS,
    issueToken,
    verifyToken,
    userFromPayload,
};
