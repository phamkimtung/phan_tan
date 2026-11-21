// auth-service/tests/sessionToken.test.js
// Kiểm thử token phiên theo tab: ký, xác thực, chống sửa, hết hạn.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.SESSION_SECRET = 'test-session-secret';

const {
    issueToken,
    verifyToken,
    userFromPayload,
} = require('../lib/sessionToken');

const USER = {
    ma_tk: 8,
    username: 'sv001',
    vai_tro: 'SINH_VIEN',
    ma_sv: 'SV001',
    ho_ten: 'Nguyễn Văn A',
};

function signBody(body, secret = process.env.SESSION_SECRET) {
    return crypto.createHmac('sha256', secret).update(body).digest('base64url');
}

test('token hợp lệ giữ đúng danh tính và hạn dùng', () => {
    const { token, payload, expiresIn } = issueToken(USER, 120);
    const verified = verifyToken(token);

    assert.ok(verified, 'token phải hợp lệ');
    assert.equal(verified.ma_tk, USER.ma_tk);
    assert.equal(verified.username, USER.username);
    assert.equal(verified.ma_sv, USER.ma_sv);
    assert.equal(verified.exp - verified.iat, 120);
    assert.equal(payload.exp - payload.iat, expiresIn);
    assert.equal(payload.jti.length > 0, true);

    const user = userFromPayload(verified);
    assert.deepEqual(user, {
        ma_tk: USER.ma_tk,
        username: USER.username,
        vai_tro: USER.vai_tro,
        ma_sv: USER.ma_sv,
        ho_ten: USER.ho_ten,
    });
});

test('token bị sửa nội dung bị từ chối', () => {
    const { token } = issueToken(USER);
    const [body, signature] = token.split('.');

    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    decoded.ma_sv = 'SV999';
    const forgedBody = Buffer.from(JSON.stringify(decoded)).toString('base64url');

    assert.equal(verifyToken(`${forgedBody}.${signature}`), null);
});

test('token ký bằng secret khác bị từ chối', () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({ ...USER, iat: now, exp: now + 60 });
    const body = Buffer.from(payload).toString('base64url');
    const token = `${body}.${signBody(body, 'secret-khac')}`;

    assert.equal(verifyToken(token), null);
});

test('token hết hạn bị từ chối', () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({ ...USER, iat: now - 120, exp: now - 60 });
    const body = Buffer.from(payload).toString('base64url');
    const token = `${body}.${signBody(body)}`;

    assert.equal(verifyToken(token), null);
});

test('định dạng token sai bị từ chối', () => {
    assert.equal(verifyToken(''), null);
    assert.equal(verifyToken('khong-co-dau-cham'), null);
    assert.equal(verifyToken('a.b.c'), null);
    assert.equal(verifyToken(null), null);
    assert.equal(verifyToken(123), null);
});
