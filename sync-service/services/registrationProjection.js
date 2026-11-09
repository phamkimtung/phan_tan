// sync-service/services/registrationProjection.js
// Áp dụng sự kiện đăng ký vào read-model Shared DB (bảng dang_ky_hoc_phan).
//
// Đảm bảo:
// - Idempotent: mỗi (nguon_node, event_id) chỉ xử lý 1 lần nhờ processed_event.
// - Chống out-of-order: chỉ ghi nếu event_id mới hơn last_event_id đã lưu.
// - Ghi projection + processed_event trong CÙNG transaction.

const EVENT_STATUS = {
    COURSE_HELD: 'PENDING',
    REG_HELD: 'PENDING',
    COURSE_REGISTERED: 'CONFIRMED',
    REG_CONFIRMED: 'CONFIRMED',
    COURSE_CANCELLED: 'CANCELLED',
    REG_CANCELLED: 'CANCELLED',
};

const VALID_STATUS = new Set(['PENDING', 'CONFIRMED', 'CANCELLED']);

function toTimestamp(value) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function toEventId(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function invalidEvent(message) {
    const error = new Error(message);
    error.code = 'INVALID_EVENT';
    error.retryable = false;
    return error;
}

function normalizeEvent(rawEvent) {
    const raw = rawEvent && typeof rawEvent === 'object' ? rawEvent : {};
    const nested = raw.payload && typeof raw.payload === 'object' ? raw.payload : {};
    const event = { ...nested, ...raw };

    const maSv = typeof event.ma_sv === 'string' ? event.ma_sv.trim() : '';
    const maLop = typeof (event.ma_lop || event.ma_lhp) === 'string'
        ? (event.ma_lop || event.ma_lhp).trim()
        : '';
    const eventType = event.event_type || event.eventType || null;
    const trangThai = EVENT_STATUS[eventType] || event.trang_thai;

    if (!maSv) throw invalidEvent('Sự kiện thiếu ma_sv.');
    if (!maLop) throw invalidEvent('Sự kiện thiếu ma_lop/ma_lhp.');
    if (!VALID_STATUS.has(trangThai)) {
        throw invalidEvent(`Sự kiện ${eventType || '(unknown)'} có trạng thái không hợp lệ: ${trangThai}`);
    }

    const sourceNode = event.source_node || event.node || null;

    return {
        ma_sv: maSv,
        ma_lhp: maLop,
        ma_mon: event.ma_mon || null,
        ma_khoa: event.ma_khoa || sourceNode || null,
        hoc_ky: event.hoc_ky || null,
        nam_hoc: event.nam_hoc || null,
        trang_thai: trangThai,
        ngay_dang_ky: toTimestamp(event.thoi_gian_dang_ky || event.ngay_dang_ky || event.occurred_at) || new Date(),
        thoi_gian_huy: toTimestamp(event.thoi_gian_huy),
        source_node: sourceNode,
        last_event_id: toEventId(event.event_id),
        ma_gd: event.ma_gd || null,
    };
}

async function claimEvent(client, event, consumerName) {
    if (event.last_event_id === null) return true;

    const claimed = await client.query(`
        INSERT INTO processed_event (nguon_node, event_id, consumer)
        VALUES ($1, $2, $3)
        ON CONFLICT DO NOTHING
        RETURNING event_id
    `, [event.source_node || 'UNKNOWN', event.last_event_id, consumerName]);

    return claimed.rowCount > 0;
}

async function upsertProjection(client, event) {
    await client.query(`
        INSERT INTO dang_ky_hoc_phan
            (ma_sv, ma_lhp, ma_mon, ma_khoa, hoc_ky, nam_hoc,
             ngay_dang_ky, trang_thai, thoi_gian_huy,
             source_node, last_event_id, synced_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
        ON CONFLICT (ma_sv, ma_lhp) DO UPDATE
        SET ma_mon        = COALESCE(EXCLUDED.ma_mon, dang_ky_hoc_phan.ma_mon),
            ma_khoa       = COALESCE(EXCLUDED.ma_khoa, dang_ky_hoc_phan.ma_khoa),
            hoc_ky        = COALESCE(EXCLUDED.hoc_ky, dang_ky_hoc_phan.hoc_ky),
            nam_hoc       = COALESCE(EXCLUDED.nam_hoc, dang_ky_hoc_phan.nam_hoc),
            ngay_dang_ky  = COALESCE(dang_ky_hoc_phan.ngay_dang_ky, EXCLUDED.ngay_dang_ky),
            trang_thai    = EXCLUDED.trang_thai,
            thoi_gian_huy = CASE
                                WHEN EXCLUDED.trang_thai = 'CANCELLED' THEN EXCLUDED.thoi_gian_huy
                                ELSE NULL
                            END,
            source_node   = COALESCE(EXCLUDED.source_node, dang_ky_hoc_phan.source_node),
            last_event_id = EXCLUDED.last_event_id,
            synced_at     = CURRENT_TIMESTAMP
        WHERE dang_ky_hoc_phan.last_event_id IS NULL
           OR (EXCLUDED.last_event_id IS NOT NULL
               AND EXCLUDED.last_event_id > dang_ky_hoc_phan.last_event_id)
    `, [
        event.ma_sv,
        event.ma_lhp,
        event.ma_mon,
        event.ma_khoa,
        event.hoc_ky,
        event.nam_hoc,
        event.ngay_dang_ky,
        event.trang_thai,
        event.thoi_gian_huy,
        event.source_node,
        event.last_event_id,
    ]);
}

async function handleRegistrationEvent(pool, rawEvent, options = {}) {
    const consumerName = options.consumer || process.env.KAFKA_CONSUMER_NAME || 'shared-db-sync';
    const event = normalizeEvent(rawEvent);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const claimed = await claimEvent(client, event, consumerName);
        if (!claimed) {
            await client.query('COMMIT');
            return { applied: false, duplicate: true, event };
        }

        await upsertProjection(client, event);
        await client.query('COMMIT');
        return { applied: true, duplicate: false, event };
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    EVENT_STATUS,
    normalizeEvent,
    handleRegistrationEvent,
};
