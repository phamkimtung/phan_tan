// registration-service/lib/outboxPayload.js
// Payload outbox dùng chung cho controller và các job nền.
// Chứa đủ dữ liệu để consumer ghi projection sang Shared DB.
const { NODE_NAME } = require('../config/db');

function buildOutboxPayload(registration) {
    return {
        ma_gd: registration.ma_gd,
        ma_sv: registration.ma_sv,
        ma_lop: registration.ma_lop,
        ma_mon: registration.ma_mon,
        ma_khoa: registration.ma_khoa || NODE_NAME,
        hoc_ky: registration.hoc_ky,
        nam_hoc: registration.nam_hoc,
        trang_thai: registration.trang_thai,
        thoi_gian_dang_ky: registration.thoi_gian_dang_ky || new Date().toISOString(),
        thoi_gian_huy: registration.thoi_gian_huy || null,
        han_giu_cho: registration.han_giu_cho || null,
        node: NODE_NAME,
    };
}

module.exports = {
    buildOutboxPayload,
};
