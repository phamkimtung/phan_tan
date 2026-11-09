// shared/redis.js
// ------------------------------------------------------------------
// Lớp Redis dùng chung cho Gateway (auth-service) và các Node khoa.
//
// Nguyên tắc an toàn:
//   - Redis chỉ là lớp GIẢM TẢI / CHỐNG OVERSERLL. PostgreSQL vẫn là
//     nguồn sự thật cuối cùng (conditional UPDATE + unique index).
//   - Nếu Redis không sẵn sàng, mọi hàm ở đây trả trạng thái "unknown"
//     và caller tự fallback về DB. Redis chết KHÔNG làm sập đăng ký.
// ------------------------------------------------------------------
const fs = require('fs');
const path = require('path');

// Cho phép chạy cả khi dependency được cài trong từng service thay vì root.
for (const candidate of [
    path.join(__dirname, '../node_modules'),
    path.join(__dirname, '../auth-service/node_modules'),
    path.join(__dirname, '../registration-service/node_modules'),
]) {
    if (fs.existsSync(candidate)) module.paths.push(candidate);
}

const { createClient } = require('redis');

const REDIS_URL = process.env.UPSTASH_REDIS_URL || process.env.REDIS_URL || '';
const REDIS_ENABLED = Boolean(REDIS_URL) &&
    !/^(false|0|off|no)$/i.test(String(process.env.REDIS_ENABLED || 'true'));

const CONNECT_TIMEOUT_MS = Number(process.env.REDIS_CONNECT_TIMEOUT_MS || 4000);
const DEFAULT_CMD_TIMEOUT_MS = Number(process.env.REDIS_CMD_TIMEOUT_MS || 800);

let client = null;
let ready = false;
let connecting = null;
let lastError = null;
let lastReadyAt = null;
const scriptShas = new Map();

function log(...args) {
    console.log('[redis]', ...args);
}

/**
 * Khởi tạo (idempotent) và trả về client nếu kết nối thành công.
 * Không bao giờ throw — lỗi được log và trả null để caller fallback DB.
 */
async function initRedis({ label = 'app' } = {}) {
    if (!REDIS_ENABLED) {
        if (!initRedis._warned) {
            initRedis._warned = true;
            log(`${label}: disabled (không có UPSTASH_REDIS_URL hoặc REDIS_ENABLED=false)`);
        }
        return null;
    }
    if (ready && client) return client;
    if (connecting) return connecting;

    connecting = (async () => {
        let candidate;
        try {
            candidate = createClient({
                url: REDIS_URL,
                // Khi mất kết nối: lệnh phải fail nhanh để caller fallback DB,
                // không xếp hàng vô hạn làm treo request.
                disableOfflineQueue: true,
                socket: {
                    connectTimeout: CONNECT_TIMEOUT_MS,
                    keepAlive: true,
                    reconnectStrategy: (retries) => Math.min(200 + retries * 250, 3000),
                },
            });

            candidate.on('error', (err) => {
                lastError = err;
                // Chỉ log khi đang ở trạng thái ready để tránh spam lúc reconnect.
                if (ready) log(`${label}: error ${err.message}`);
            });
            candidate.on('ready', () => {
                ready = true;
                lastError = null;
                lastReadyAt = new Date();
                log(`${label}: ready`);
            });
            candidate.on('end', () => {
                ready = false;
                log(`${label}: connection closed`);
            });

            await candidate.connect();
            client = candidate;
            ready = true;
            lastReadyAt = new Date();
            lastError = null;
            log(`${label}: connected`);
            return client;
        } catch (err) {
            lastError = err;
            ready = false;
            if (candidate) {
                try { await candidate.disconnect(); } catch { /* ignore */ }
            }
            log(`${label}: unavailable -> fallback DB (${err.message})`);
            return null;
        }
    })().finally(() => {
        connecting = null;
    });

    return connecting;
}

function getRedis() {
    return ready && client ? client : null;
}

function isRedisReady() {
    return ready;
}

function redisEnabled() {
    return REDIS_ENABLED;
}

function redisInfo() {
    return {
        enabled: REDIS_ENABLED,
        ready,
        lastReadyAt: lastReadyAt ? lastReadyAt.toISOString() : null,
        lastError: lastError ? lastError.message : null,
    };
}

async function closeRedis() {
    const current = client;
    client = null;
    ready = false;
    if (!current) return;
    try {
        if (current.isOpen) await current.quit();
    } catch { /* ignore */ }
    try {
        if (current.isOpen) await current.disconnect();
    } catch { /* ignore */ }
}

/**
 * Timeout cho từng lệnh Redis. Nếu Redis chậm, request không bị treo.
 */
function withTimeout(promise, ms = DEFAULT_CMD_TIMEOUT_MS, label = 'redis') {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout sau ${ms}ms`)), ms);
        // Không giữ event loop sống chỉ vì timer này.
        if (timer.unref) timer.unref();
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Chạy Lua script, cache SHA để dùng EVALSHA (giảm băng thông).
 */
async function runScript(c, script, keys = [], args = [], timeoutMs = DEFAULT_CMD_TIMEOUT_MS) {
    let sha = scriptShas.get(script);
    if (!sha) {
        sha = await withTimeout(c.scriptLoad(script), timeoutMs, 'scriptLoad');
        scriptShas.set(script, sha);
    }
    const call = (hash) => c.evalSha(hash, {
        keys,
        arguments: args.map((v) => (v === null || v === undefined ? '' : String(v))),
    });
    try {
        return await withTimeout(call(sha), timeoutMs, 'evalSha');
    } catch (err) {
        if (err && /NOSCRIPT/i.test(err.message)) {
            const newSha = await withTimeout(c.scriptLoad(script), timeoutMs, 'scriptLoad');
            scriptShas.set(script, newSha);
            return withTimeout(call(newSha), timeoutMs, 'evalSha');
        }
        throw err;
    }
}

module.exports = {
    initRedis,
    getRedis,
    isRedisReady,
    redisEnabled,
    redisInfo,
    closeRedis,
    withTimeout,
    runScript,
};
