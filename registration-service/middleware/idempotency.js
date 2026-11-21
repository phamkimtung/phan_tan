// registration-service/middleware/idempotency.js
// Idempotency cho các POST nội bộ (register / confirm-batch / cancel).
//
// Mục đích: Gateway có thể retry cùng một request sang node phụ khi node
// chính timeout/5xx. Node phụ (cùng Node DB) thấy key đã xử lý thì trả lại
// đúng response cũ thay vì ghi lại — sinh viên không bị 409 "đã đăng ký".
//
// - Key nằm ở header x-idempotency-key (Gateway sinh 1 key cho mỗi request).
// - fingerprint chặn việc dùng lại key cho một thao tác/body khác.
// - record được lưu trong CHÍNH Node DB nên chính/phụ dùng chung.
// - Nếu bảng chưa được migrate -> fail-open, không làm hỏng đăng ký.
const crypto = require('node:crypto');

const HEADER = 'x-idempotency-key';
const MAX_KEY_LENGTH = 200;
const DEFAULT_TTL_HOURS = 24;

function createIdempotencyMiddleware({
    pool,
    nodeName = process.env.NODE_NAME || 'CNTT',
    ttlHours = DEFAULT_TTL_HOURS,
} = {}) {
    const inFlight = new Map();
    let warnedMissingTable = false;

    function warnOnce(message) {
        if (warnedMissingTable) return;
        warnedMissingTable = true;
        console.warn(`[Idempotency/${nodeName}] ${message}`);
    }

    function fingerprintOf(req) {
        const material = JSON.stringify([
            req.method,
            req.originalUrl,
            req.headers['x-user-ma-sv'] || '',
            req.body || {},
        ]);
        return crypto.createHash('sha256').update(material).digest('hex');
    }

    async function readRecord(key) {
        const { rows } = await pool.query(`
            SELECT status, response, fingerprint
            FROM idempotency_record
            WHERE node_name = $1 AND idem_key = $2 AND expires_at > CURRENT_TIMESTAMP
        `, [nodeName, key]);
        return rows[0] || null;
    }

    async function saveRecord(key, fingerprint, status, response) {
        await pool.query(`
            INSERT INTO idempotency_record
                (node_name, idem_key, fingerprint, status, response, expires_at)
            VALUES ($1, $2, $3, $4, $5::jsonb,
                    CURRENT_TIMESTAMP + ($6::numeric * INTERVAL '1 hour'))
            ON CONFLICT (node_name, idem_key) DO NOTHING
        `, [nodeName, key, fingerprint, status, JSON.stringify(response ?? null), ttlHours]);
    }

    return async function idempotency(req, res, next) {
        if (req.method !== 'POST') return next();

        const rawKey = req.headers[HEADER];
        const key = typeof rawKey === 'string' ? rawKey.trim() : '';
        if (!key || key.length > MAX_KEY_LENGTH) return next();

        const lockKey = `${nodeName}:${key}`;
        const fingerprint = fingerprintOf(req);

        // Hai request cùng key đến cùng lúc (primary nhận xong nhưng còn chưa
        // kịp lưu record, gateway đã retry sang standby): request sau đợi
        // request đầu xong rồi đọc lại record.
        let release = null;
        if (inFlight.has(lockKey)) {
            try {
                await inFlight.get(lockKey);
            } catch {
                // Bỏ qua, vẫn thử đọc record bên dưới.
            }
        } else {
            const gate = new Promise((resolve) => { release = resolve; });
            inFlight.set(lockKey, gate);
            const releaseOnce = () => {
                if (inFlight.get(lockKey) === gate) inFlight.delete(lockKey);
                // Express có thể emit cả 'finish' lẫn 'close' cho cùng 1 response.
                // Chỉ được resolve promise đúng 1 lần, nếu không lần 2 gọi
                // release() sau khi đã set null sẽ ném TypeError và crash node.
                if (!release) return;
                const done = release;
                release = null;
                done();
            };
            res.once('finish', releaseOnce);
            res.once('close', releaseOnce);
        }

        try {
            let stored = null;
            try {
                stored = await readRecord(key);
            } catch (err) {
                warnOnce(`chưa có bảng idempotency_record (${err.message}); bỏ qua idempotency.`);
            }

            if (stored) {
                if (stored.fingerprint !== fingerprint) {
                    return res.status(409).json({
                        error: 'Idempotency key đã được dùng cho một yêu cầu khác.',
                        code: 'IDEMPOTENCY_CONFLICT',
                    });
                }
                let body = stored.response;
                if (typeof body === 'string') {
                    try { body = JSON.parse(body); } catch { /* giữ nguyên */ }
                }
                res.set('X-Idempotent-Replay', 'true');
                return res.status(stored.status).json(body);
            }

            // Chỉ owner lưu response; waiter đã đọc record ở trên.
            if (release) {
                // Chỉ bọc res.json. Gọi thẳng res.send gốc để không bị
                // đệ quy (res.json của Express tự gọi this.send).
                const originalSend = res.send.bind(res);
                let captured = false;

                // Lưu record TRƯỚC khi gửi response để request retry sang
                // node phụ (cùng DB) chắc chắn đọc được kết quả cũ.
                res.json = async (body) => {
                    if (captured) return res;
                    captured = true;
                    const status = res.statusCode;
                    const payload = body === undefined ? null : body;
                    try {
                        await saveRecord(key, fingerprint, status, payload);
                    } catch (err) {
                        warnOnce(`lưu response lỗi: ${err.message}`);
                    }
                    return originalSend(payload);
                };
            }

            return next();
        } catch (err) {
            warnOnce(`lỗi không mong đợi: ${err.message}`);
            return next();
        }
    };
}

module.exports = { createIdempotencyMiddleware };
