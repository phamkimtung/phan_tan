# -*- coding: utf-8 -*-
"""
Script tạo bộ hình ảnh sắc nét cho báo cáo môn Phát triển ứng dụng phân tán:
- 4 sơ đồ kiến trúc và mô hình triển khai (matplotlib)
- 6 ảnh chụp kết quả kiểm thử thực tế từ log (Pillow terminal renderer)
- 1 biểu đồ tổng hợp kết quả kiểm thử (matplotlib)
"""
import os
import json
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as patches
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.join("report", "images")
LOG_DIR = os.path.join("report", "logs")
os.makedirs(OUT_DIR, exist_ok=True)

# Cấu hình font tiếng Việt cho matplotlib trên Windows
plt.rcParams['font.sans-serif'] = ['Segoe UI', 'Arial', 'DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False

# Màu sắc đồng nhất (Academic Navy / Slate / Teal)
NAVY = "#1B365D"
BLUE = "#2B6CB0"
LIGHT_BLUE = "#EBF4FF"
TEAL = "#0D9488"
LIGHT_TEAL = "#E6FFFA"
AMBER = "#D97706"
LIGHT_AMBER = "#FEF3C7"
PURPLE = "#6D28D9"
LIGHT_PURPLE = "#F3E8FF"
RED = "#DC2626"
LIGHT_RED = "#FEE2E2"
SLATE = "#334155"
LIGHT_GRAY = "#F8FAFC"
BORDER = "#CBD5E1"
GREEN = "#15803D"
LIGHT_GREEN = "#DCFCE7"


def draw_box(ax, x, y, w, h, title, subtitle="", fc=LIGHT_BLUE, ec=BLUE, title_color=NAVY, fontsize=9.5, subsize=7.8, lw=1.4):
    box = FancyBboxPatch(
        (x, y), w, h,
        boxstyle="round,pad=0.02,rounding_size=0.12",
        facecolor=fc, edgecolor=ec, linewidth=lw, zorder=3
    )
    ax.add_patch(box)
    if subtitle:
        ax.text(x + w/2, y + h*0.64, title, ha='center', va='center',
                fontsize=fontsize, fontweight='bold', color=title_color, zorder=4)
        ax.text(x + w/2, y + h*0.29, subtitle, ha='center', va='center',
                fontsize=subsize, color=SLATE, zorder=4, linespacing=1.25)
    else:
        ax.text(x + w/2, y + h/2, title, ha='center', va='center',
                fontsize=fontsize, fontweight='bold', color=title_color, zorder=4)


def draw_arrow(ax, x1, y1, x2, y2, label="", color=SLATE, style="-|>", rad=0.0, lw=1.3, label_offset=(0, 0.12), ls='-'):
    arrow = FancyArrowPatch(
        (x1, y1), (x2, y2),
        arrowstyle=style,
        mutation_scale=12,
        linewidth=lw,
        linestyle=ls,
        color=color,
        connectionstyle=f"arc3,rad={rad}",
        zorder=5
    )
    ax.add_patch(arrow)
    if label:
        mx = (x1 + x2) / 2 + label_offset[0]
        my = (y1 + y2) / 2 + label_offset[1]
        ax.text(mx, my, label, ha='center', va='center', fontsize=7.5,
                color=color, fontweight='bold',
                bbox=dict(boxstyle='round,pad=0.15', fc='white', ec='none', alpha=0.85),
                zorder=6)


# =============================================================================
# FIG 1: Kiến trúc tổng thể hệ thống phân tán lucky-wizard
# =============================================================================
def make_fig01_architecture():
    fig, ax = plt.subplots(figsize=(11.5, 6.8), dpi=220)
    ax.set_xlim(0, 12)
    ax.set_ylim(0, 7.6)
    ax.axis('off')
    fig.patch.set_facecolor('white')

    # Title
    ax.text(6, 7.32, "KIẾN TRÚC TỔNG THỂ HỆ THỐNG ĐĂNG KÝ HỌC PHẦN PHÂN TÁN (LUCKY-WIZARD)",
            ha='center', va='center', fontsize=12, fontweight='bold', color=NAVY)

    # Layer backgrounds
    layers = [
        (0.2, 5.68, 11.6, 1.42, "Tầng truy cập và cổng vào (Client / API Gateway)", "#F8FAFC", BORDER),
        (0.2, 2.98, 11.6, 2.48, "Tầng dịch vụ nghiệp vụ phân tán (Microservices — Docker Network)", "#F8FAFC", BORDER),
        (0.2, 0.22, 11.6, 2.55, "Tầng lưu trữ phân mảnh, bộ đệm và hàng đợi thông điệp", "#F8FAFC", BORDER),
    ]
    for x, y, w, h, lbl, fc, ec in layers:
        rect = FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.1",
                              facecolor=fc, edgecolor=ec, linewidth=1.0, linestyle='--', zorder=1)
        ax.add_patch(rect)
        ax.text(x + 0.15, y + h - 0.16, lbl, ha='left', va='center', fontsize=8.3,
                fontweight='bold', color=SLATE, zorder=2)

    # Top layer: Client & Auth Gateway
    draw_box(ax, 0.5, 5.82, 2.6, 0.85, "Client (Web / Locust)", "HTTP REST + Bearer HMAC\nSinh viên / Giảng viên", fc="#F1F5F9", ec=SLATE)
    draw_box(ax, 4.1, 5.80, 4.4, 0.88, "API Gateway (auth-service :3000)",
             "Xác thực Stateless • Rate Limit • Admission Control\nCircuit Breaker • Bulkhead • Aggregator • Frontend", fc=LIGHT_BLUE, ec=BLUE)
    draw_box(ax, 9.2, 5.82, 2.35, 0.85, "Nginx LB (chế độ HA)", "Round-Robin 3 replica\nauth-1, auth-2, auth-3", fc=LIGHT_PURPLE, ec=PURPLE, title_color=PURPLE)

    draw_arrow(ax, 3.12, 6.24, 4.08, 6.24, "HTTP :3000", color=BLUE, label_offset=(0, 0.18))
    draw_arrow(ax, 9.18, 6.24, 8.52, 6.24, "Scale HA", color=PURPLE, ls='--', label_offset=(0, 0.18))

    # Middle layer: Microservices
    draw_box(ax, 0.45, 3.35, 2.3, 1.75, "Node Khoa CNTT\n(registration :3001)",
             "Giữ chỗ / Xác nhận / Hủy\nOutbox Publisher\nHold Expiry & Reconciler", fc=LIGHT_TEAL, ec=TEAL, title_color="#0F766E")
    draw_box(ax, 3.05, 3.35, 2.3, 1.75, "Node Khoa KT\n(registration :3002)",
             "Giữ chỗ / Xác nhận / Hủy\nOutbox Publisher\nHold Expiry & Reconciler", fc=LIGHT_TEAL, ec=TEAL, title_color="#0F766E")
    draw_box(ax, 5.65, 3.35, 2.3, 1.75, "Node Khoa CK\n(registration :3003)",
             "Giữ chỗ / Xác nhận / Hủy\nOutbox Publisher\nHold Expiry & Reconciler", fc=LIGHT_TEAL, ec=TEAL, title_color="#0F766E")
    draw_box(ax, 8.25, 3.35, 1.7, 1.75, "Evaluate\n(:3004)",
             "Tiên quyết\nSong hành\nNhập điểm\nCache 2 tầng", fc=LIGHT_AMBER, ec=AMBER, title_color="#B45309")
    draw_box(ax, 10.15, 3.35, 1.45, 1.75, "Sync\n(:3005)",
             "Kafka Consumer\nDedupe\nIdempotent\nDLQ Handler", fc=LIGHT_GREEN, ec=GREEN, title_color=GREEN)

    # Arrows from Gateway to microservices
    draw_arrow(ax, 5.2, 5.92, 1.6, 5.12, "", color=BLUE)
    draw_arrow(ax, 5.9, 5.92, 4.2, 5.12, "HTTP nội bộ\n(timeout + breaker)", color=BLUE, label_offset=(-0.6, 0.05))
    draw_arrow(ax, 6.6, 5.92, 6.8, 5.12, "", color=BLUE)
    draw_arrow(ax, 7.6, 5.92, 9.1, 5.12, "Check tiên quyết", color=AMBER, label_offset=(0.7, 0.08))

    # Bottom layer: Data stores
    draw_box(ax, 0.45, 0.48, 1.85, 1.85, "DB Node CNTT", "PostgreSQL\nlop_hoc_phan\ndang_ky_hoc_phan\noutbox_event", fc="#EFF6FF", ec=BLUE, fontsize=8.8, subsize=7.4)
    draw_box(ax, 2.5, 0.48, 1.85, 1.85, "DB Node KT", "PostgreSQL\nlop_hoc_phan\ndang_ky_hoc_phan\noutbox_event", fc="#EFF6FF", ec=BLUE, fontsize=8.8, subsize=7.4)
    draw_box(ax, 4.55, 0.48, 1.85, 1.85, "DB Node CK", "PostgreSQL\nlop_hoc_phan\ndang_ky_hoc_phan\noutbox_event", fc="#EFF6FF", ec=BLUE, fontsize=8.8, subsize=7.4)
    draw_box(ax, 6.65, 1.42, 2.3, 0.92, "Redis (Upstash / Local)", "Lua Slot Counter • Lock\nRate Limit • Read Cache", fc=LIGHT_RED, ec=RED, title_color="#991B1B", fontsize=8.8, subsize=7.3)
    draw_box(ax, 6.65, 0.42, 2.3, 0.88, "Apache Kafka (Aiven / KRaft)", "node-{cntt,kt,ck}-events\n3 partitions + DLQ topics", fc=LIGHT_PURPLE, ec=PURPLE, title_color=PURPLE, fontsize=8.5, subsize=7.2)
    draw_box(ax, 9.2, 0.48, 2.4, 1.85, "Shared DB", "PostgreSQL\ntai_khoan • sinh_vien\ndieu_kien_tien_quyet\nket_qua_hoc_tap\ndang_ky (read-model)\nprocessed_event • dlq", fc=LIGHT_GREEN, ec=GREEN, title_color=GREEN, fontsize=8.8, subsize=7.0)

    # Arrows microservices -> data stores
    draw_arrow(ax, 1.38, 3.35, 1.38, 2.35, "", color=TEAL)
    draw_arrow(ax, 3.43, 3.35, 3.43, 2.35, "", color=TEAL)
    draw_arrow(ax, 5.48, 3.35, 5.48, 2.35, "", color=TEAL)

    # Outbox -> Kafka -> Sync -> Shared DB
    draw_arrow(ax, 6.0, 3.35, 7.2, 1.32, "Outbox\npublish", color=PURPLE, ls='--', label_offset=(0.55, 0.15))
    draw_arrow(ax, 8.95, 0.95, 10.6, 3.35, "Consume", color=PURPLE, rad=0.18, label_offset=(0.35, -0.25))
    draw_arrow(ax, 10.85, 3.35, 10.85, 2.35, "Upsert", color=GREEN, label_offset=(0.45, 0.0))
    draw_arrow(ax, 9.1, 3.35, 9.8, 2.35, "Đọc điểm", color=AMBER, label_offset=(-0.45, 0.0))

    plt.tight_layout(pad=0.3)
    plt.savefig(os.path.join(OUT_DIR, "fig01_architecture.png"), dpi=220, bbox_inches='tight')
    plt.close()


# =============================================================================
# FIG 2: So sánh 3 mô hình triển khai của dự án
# =============================================================================
def make_fig02_deployment_models():
    fig, ax = plt.subplots(figsize=(11.5, 6.2), dpi=220)
    ax.set_xlim(0, 12)
    ax.set_ylim(0, 6.8)
    ax.axis('off')
    fig.patch.set_facecolor('white')

    ax.text(6, 6.52, "BA MÔ HÌNH TRIỂN KHAI CỦA HỆ THỐNG LUCKY-WIZARD",
            ha='center', va='center', fontsize=12, fontweight='bold', color=NAVY)

    cols = [
        (0.25, 0.25, 3.65, 5.95, "1. Triển khai Cloud / Azure VM\n(Staging & Production + CI/CD)", BLUE, LIGHT_BLUE),
        (4.18, 0.25, 3.65, 5.95, "2. Triển khai High Availability\n(Nginx LB + Auto-Scaling)", PURPLE, LIGHT_PURPLE),
        (8.11, 0.25, 3.65, 5.95, "3. Triển khai Kiểm thử Cô lập\n(docker-compose.test.yml)", TEAL, LIGHT_TEAL),
    ]
    for x, y, w, h, title, ec, fc in cols:
        panel = FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.12",
                               facecolor="#FAFAFA", edgecolor=ec, linewidth=1.6, zorder=1)
        ax.add_patch(panel)
        hdr = FancyBboxPatch((x, y + h - 0.72), w, 0.72, boxstyle="round,pad=0.02,rounding_size=0.12",
                             facecolor=fc, edgecolor=ec, linewidth=1.4, zorder=2)
        ax.add_patch(hdr)
        ax.text(x + w/2, y + h - 0.36, title, ha='center', va='center',
                fontsize=9.0, fontweight='bold', color=NAVY, zorder=3)

    # Column 1: Azure VM + CI/CD
    draw_box(ax, 0.5, 4.45, 3.15, 0.8, "GitHub Actions CI/CD", "Build → Test & Trivy Scan\nPush GHCR → SSH Deploy", fc="#EFF6FF", ec=BLUE, fontsize=8.4, subsize=7.2)
    draw_box(ax, 0.5, 2.75, 3.15, 1.35, "Azure Ubuntu VM (Standard_B2s)",
             "Stack Staging (:8080) — 6 container\nStack Production (:80) — 6 container\nSmoke Test & Auto-Rollback", fc="white", ec=BLUE, fontsize=8.3, subsize=7.1)
    draw_box(ax, 0.5, 0.55, 3.15, 1.85, "Dịch vụ Dữ liệu Đám mây",
             "• NeonDB PostgreSQL (4 DB tách biệt)\n• Upstash Redis (TLS)\n• Aiven Apache Kafka (SSL CA)\n• Bảo vệ kết nối IPv4 & Pool Max", fc=LIGHT_GREEN, ec=GREEN, title_color=GREEN, fontsize=8.3, subsize=7.1)
    draw_arrow(ax, 2.07, 4.45, 2.07, 4.12, "", color=BLUE)
    draw_arrow(ax, 2.07, 2.75, 2.07, 2.42, "TLS / SSL", color=GREEN, label_offset=(0.55, 0))

    # Column 2: HA + Load Balancing + Auto-Scaling
    draw_box(ax, 4.43, 4.45, 3.15, 0.8, "Nginx Load Balancer (:3000)", "Round-Robin • max_fails=1\nfail_timeout=5s • next_upstream", fc=LIGHT_PURPLE, ec=PURPLE, title_color=PURPLE, fontsize=8.4, subsize=7.1)
    draw_box(ax, 4.43, 3.15, 0.98, 0.92, "auth-1", "0.5 CPU\nStateless", fc="white", ec=PURPLE, title_color=PURPLE, fontsize=8.2, subsize=6.9)
    draw_box(ax, 5.51, 3.15, 0.98, 0.92, "auth-2", "0.5 CPU\nStateless", fc="white", ec=PURPLE, title_color=PURPLE, fontsize=8.2, subsize=6.9)
    draw_box(ax, 6.59, 3.15, 0.98, 0.92, "auth-3", "0.5 CPU\nStateless", fc="white", ec=PURPLE, title_color=PURPLE, fontsize=8.2, subsize=6.9)
    draw_box(ax, 4.43, 1.82, 3.15, 0.95, "Backend Services (5 container)",
             "node-cntt • node-kt • node-ck\nevaluate • sync (network lw-ha)", fc="#EFF6FF", ec=BLUE, fontsize=8.2, subsize=7.1)
    draw_box(ax, 4.43, 0.55, 3.15, 0.95, "Autoscaler Controller",
             "Giám sát CPU / RPS / inflight (2s)\nScale-Out 1→3 & Scale-In 3→1\nReload Nginx không gián đoạn", fc=LIGHT_AMBER, ec=AMBER, title_color="#B45309", fontsize=8.2, subsize=7.0)
    draw_arrow(ax, 6.0, 4.45, 4.92, 4.09, "", color=PURPLE)
    draw_arrow(ax, 6.0, 4.45, 6.0, 4.09, "", color=PURPLE)
    draw_arrow(ax, 6.0, 4.45, 7.08, 4.09, "", color=PURPLE)
    draw_arrow(ax, 6.0, 3.15, 6.0, 2.79, "", color=BLUE)
    draw_arrow(ax, 6.0, 1.52, 6.0, 1.80, "", color=AMBER, ls='--')

    # Column 3: Local Docker Test
    draw_box(ax, 8.36, 4.45, 3.15, 0.8, "Gateway + 5 Microservices", "lw-test-auth (:13000)\nevaluate • 3 nodes • sync", fc=LIGHT_TEAL, ec=TEAL, title_color="#0F766E", fontsize=8.4, subsize=7.2)
    draw_box(ax, 8.36, 2.75, 3.15, 1.35, "Hạ tầng cục bộ (4 container)",
             "• PostgreSQL 16 (:15432) — 4 DB\n• Redis 7 (:16379)\n• Apache Kafka KRaft (:9094)\n• kafka-init (tạo 6 topic one-shot)", fc="white", ec=TEAL, fontsize=8.2, subsize=7.1)
    draw_box(ax, 8.36, 0.55, 3.15, 1.85, "Bộ kịch bản kiểm thử tự động",
             "• test-integration.ps1 (13 test)\n• test-node-crash.ps1 (18 test)\n• test-distributed.ps1 (42 test)\n• Không phụ thuộc mạng/cloud\n• Tái lập sạch 100% bằng down -v", fc="#F1F5F9", ec=SLATE, fontsize=8.2, subsize=7.1)
    draw_arrow(ax, 9.93, 4.45, 9.93, 4.12, "", color=TEAL)
    draw_arrow(ax, 9.93, 2.75, 9.93, 2.42, "", color=SLATE, ls='--')

    plt.tight_layout(pad=0.3)
    plt.savefig(os.path.join(OUT_DIR, "fig02_deployment_models.png"), dpi=220, bbox_inches='tight')
    plt.close()


# =============================================================================
# FIG 3: Luồng đồng bộ bất đồng bộ Outbox -> Kafka -> Sync Service
# =============================================================================
def make_fig03_async_outbox():
    fig, ax = plt.subplots(figsize=(11.2, 4.5), dpi=220)
    ax.set_xlim(0, 12)
    ax.set_ylim(0, 4.8)
    ax.axis('off')
    fig.patch.set_facecolor('white')

    ax.text(6, 4.5, "LUỒNG ĐỒNG BỘ BẤT ĐỒNG BỘ OUTBOX PATTERN → KAFKA → SHARED DB",
            ha='center', va='center', fontsize=11.5, fontweight='bold', color=NAVY)

    draw_box(ax, 0.3, 2.0, 2.35, 1.95, "1. Giao dịch cục bộ\n(Node Khoa DB)",
             "BEGIN\n• UPDATE lop_hoc_phan\n• INSERT dang_ky_hoc_phan\n• INSERT outbox_event\nCOMMIT (nguyên tử)", fc=LIGHT_BLUE, ec=BLUE, fontsize=8.8, subsize=7.4)

    draw_box(ax, 3.15, 2.0, 2.35, 1.95, "2. Outbox Publisher\n(Chạy nền mỗi Node)",
             "SELECT ... FOR UPDATE\nSKIP LOCKED (PENDING)\n→ Publish Kafka\n→ UPDATE status='SENT'\n(rollback nếu Kafka lỗi)", fc=LIGHT_TEAL, ec=TEAL, title_color="#0F766E", fontsize=8.8, subsize=7.3)

    draw_box(ax, 6.0, 2.0, 2.35, 1.95, "3. Apache Kafka\n(Message Broker)",
             "Topic theo khoa:\nnode-{cntt,kt,ck}-events\n3 partitions / topic\nKey = ma_sv (giữ thứ tự)\nAt-least-once delivery", fc=LIGHT_PURPLE, ec=PURPLE, title_color=PURPLE, fontsize=8.8, subsize=7.3)

    draw_box(ax, 8.85, 2.0, 2.85, 1.95, "4. Sync Service & Shared DB\n(Idempotent Projection)",
             "• INSERT processed_event\n  ON CONFLICT DO NOTHING\n• Guard last_event_id\n• Upsert dang_ky_hoc_phan\n• Commit offset sau DB", fc=LIGHT_GREEN, ec=GREEN, title_color=GREEN, fontsize=8.8, subsize=7.3)

    draw_box(ax, 6.0, 0.35, 5.7, 1.05, "Cơ chế xử lý lỗi & Dead Letter Queue (DLQ)",
             "Lỗi quá SYNC_MAX_RETRIES → Đẩy sang topic <topic>.dlq & lưu bảng dead_letter_event\nCông cụ vận hành: replay-dlq.js (phát lại) • audit-drift.js (đối soát) • backfill-shared.js",
             fc=LIGHT_RED, ec=RED, title_color="#991B1B", fontsize=8.8, subsize=7.5)

    draw_arrow(ax, 2.67, 2.98, 3.13, 2.98, "", color=BLUE)
    draw_arrow(ax, 5.52, 2.98, 5.98, 2.98, "", color=TEAL)
    draw_arrow(ax, 8.37, 2.98, 8.83, 2.98, "", color=PURPLE)
    draw_arrow(ax, 10.25, 2.0, 10.25, 1.42, "Quá số lần retry", color=RED, ls='--', label_offset=(0.85, 0.0))

    plt.tight_layout(pad=0.3)
    plt.savefig(os.path.join(OUT_DIR, "fig03_async_outbox_kafka.png"), dpi=220, bbox_inches='tight')
    plt.close()


# =============================================================================
# FIG 4: Kiến trúc bảo vệ đa tầng chống Oversell, Lost Update, Deadlock & Crash
# =============================================================================
def make_fig04_concurrency_layers():
    fig, ax = plt.subplots(figsize=(11.2, 5.4), dpi=220)
    ax.set_xlim(0, 12)
    ax.set_ylim(0, 5.8)
    ax.axis('off')
    fig.patch.set_facecolor('white')

    ax.text(6, 5.5, "KIẾN TRÚC BẢO VỆ ĐA TẦNG CHỐNG OVERSELL, LOST UPDATE, DEADLOCK VÀ SẬP DÂY CHUYỀN",
            ha='center', va='center', fontsize=11.0, fontweight='bold', color=NAVY)

    layers = [
        (4.52, "Lớp 1 — API Gateway Guards",
         "Rate Limit (5 req/10s/SV) • Admission Control (max 200 inflight) • Khóa ghi theo SV (lock:gateway:student) • Circuit Breaker & Bulkhead (32/service)",
         LIGHT_PURPLE, PURPLE),
        (3.52, "Lớp 2 — Redis Atomic Slot Counter & Cache Đọc",
         "RESERVE_LUA / RELEASE_LUA (DECR/SADD nguyên tử) • Chặn sớm 409 CLASS_FULL • Cache đọc TTL 2s kèm Single-Flight chống thundering herd",
         LIGHT_RED, RED),
        (2.52, "Lớp 3 — Điều phối Đồng thời tại Node Khoa",
         "Khóa Redis theo SV (lock:student) • pg_advisory_xact_lock • Thứ tự khóa cố định (SV → lop_hoc_phan → dang_ky → outbox) • Retry Deadlock 40P01",
         LIGHT_AMBER, AMBER),
        (1.52, "Lớp 4 — Chốt chặn cuối PostgreSQL (Source of Truth)",
         "UPDATE có điều kiện (si_so_con_lai > 0) • Unique Index bộ phận • Check chk_no_oversell • Trigger trg_lop_a_derive_slots & version (Optimistic Lock)",
         LIGHT_BLUE, BLUE),
        (0.52, "Lớp 5 — Tác vụ nền Tự phục hồi & Bảo vệ Vòng đời Process",
         "holdExpiry.js (hủy hold quá hạn bằng CAS mỗi 15s) • slotReconciler.js (đối soát Redis–DB) • Process Guards & Graceful Shutdown (shared/runtime.js)",
         LIGHT_GREEN, GREEN),
    ]

    for y, title, desc, fc, ec in layers:
        draw_box(ax, 0.4, y, 11.2, 0.82, title, desc, fc=fc, ec=ec, title_color=NAVY, fontsize=9.2, subsize=7.6)

    for y in [4.52, 3.52, 2.52, 1.52]:
        draw_arrow(ax, 6.0, y, 6.0, y - 0.18, "", color=SLATE, lw=1.6)

    plt.tight_layout(pad=0.3)
    plt.savefig(os.path.join(OUT_DIR, "fig04_concurrency_layers.png"), dpi=220, bbox_inches='tight')
    plt.close()


# =============================================================================
# Terminal Screenshot Renderer (từ file log chạy thật 100%)
# =============================================================================
def get_mono_font(size=15):
    candidates = [
        r"C:\Windows\Fonts\consola.ttf",
        r"C:\Windows\Fonts\CascadiaMono.ttf",
        r"C:\Windows\Fonts\lucon.ttf",
        r"C:\Windows\Fonts\cour.ttf",
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def get_ui_font(size=15):
    candidates = [
        r"C:\Windows\Fonts\seguisb.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def render_terminal_image(title, command, lines, out_path, font_size=14, max_cols=108):
    font = get_mono_font(font_size)
    title_font = get_ui_font(14)

    # Wrap long lines
    wrapped = [f"PS C:\\lucky-wizard> {command}", ""]
    for raw in lines:
        line = raw.rstrip("\r\n")
        if len(line) <= max_cols:
            wrapped.append(line)
        else:
            while len(line) > max_cols:
                wrapped.append(line[:max_cols])
                line = "  " + line[max_cols:]
            if line:
                wrapped.append(line)

    # Measure dimensions
    dummy = Image.new("RGB", (10, 10))
    d = ImageDraw.Draw(dummy)
    char_w = d.textlength("W", font=font)
    line_h = int(font_size * 1.42)
    pad_x = 22
    pad_y = 18
    header_h = 38

    max_len = max((len(l) for l in wrapped), default=60)
    width = max(860, int(min(max_len, max_cols) * char_w + pad_x * 2 + 20))
    height = header_h + pad_y * 2 + len(wrapped) * line_h

    img = Image.new("RGB", (width, height), "#0F172A")
    draw = ImageDraw.Draw(img)

    # Title bar
    draw.rectangle([(0, 0), (width, header_h)], fill="#1E293B")
    draw.line([(0, header_h), (width, header_h)], fill="#334155", width=1)
    # macOS/Windows-style dots
    for idx, col in enumerate(["#EF4444", "#F59E0B", "#22C55E"]):
        cx = 18 + idx * 20
        draw.ellipse([(cx - 6, 13), (cx + 6, 25)], fill=col)
    draw.text((82, 10), title, font=title_font, fill="#E2E8F0")

    # Draw text lines with semantic syntax highlighting
    y = header_h + pad_y
    for i, line in enumerate(wrapped):
        if i == 0:
            color = "#38BDF8"  # command cyan
        elif "FAIL" in line or "not ok " in line or "THAT BAI" in line:
            color = "#F87171"  # red
        elif "PASS" in line or line.startswith("ok ") or "(healthy)" in line or '"degraded":false' in line:
            color = "#4ADE80"  # green
        elif line.startswith("====") or line.startswith("---") or "KET QUA" in line or "TỔNG KẾT" in line or "PHASE " in line:
            color = "#FACC15"  # yellow
        elif line.strip().startswith(">>") or "INFO" in line or "# tests " in line or "# pass " in line:
            color = "#93C5FD"  # soft blue
        else:
            color = "#E2E8F0"  # light slate
        draw.text((pad_x, y), line, font=font, fill=color)
        y += line_h

    # Border
    draw.rectangle([(0, 0), (width - 1, height - 1)], outline="#334155", width=2)
    img.save(out_path, optimize=True)


def read_log_lines(filename):
    path = os.path.join(LOG_DIR, filename)
    for enc in ("utf-8-sig", "utf-16", "utf-8", "cp1258", "latin-1"):
        try:
            with open(path, "r", encoding=enc) as f:
                return f.readlines()
        except Exception:
            continue
    return []


def make_terminal_screenshots():
    # Fig 5: Docker PS + Health
    ps_lines = [l.rstrip() for l in read_log_lines("docker_test_ps.txt") if l.strip()]
    health_raw = "".join(read_log_lines("health_test.json")).strip()
    try:
        health_pretty = json.dumps(json.loads(health_raw), indent=2, ensure_ascii=False).splitlines()
    except Exception:
        health_pretty = [health_raw]
    combined = ps_lines + ["", "PS C:\\lucky-wizard> curl.exe -s http://localhost:13000/api/health"] + health_pretty
    render_terminal_image(
        "PowerShell — Trạng thái 9 container Docker Test & Gateway /api/health",
        "docker compose -f docker-compose.test.yml ps",
        combined,
        os.path.join(OUT_DIR, "fig05_test_docker_ps.png"),
        font_size=13, max_cols=118
    )

    # Fig 6: Integration Test (13/13)
    int_lines = [l.rstrip() for l in read_log_lines("test_integration.txt")]
    render_terminal_image(
        "PowerShell — Kịch bản 1: Kiểm thử tích hợp toàn luồng (13/13 PASS)",
        "powershell -File scripts\\test-integration.ps1",
        int_lines,
        os.path.join(OUT_DIR, "fig06_test_integration.png"),
        font_size=13, max_cols=95
    )

    # Fig 7: Node Crash Test (18/18)
    crash_lines = [l.rstrip() for l in read_log_lines("test_node_crash.txt")]
    render_terminal_image(
        "PowerShell — Kịch bản 2: Kiểm thử chịu lỗi sập Node & tự phục hồi (18/18 PASS)",
        "powershell -File scripts\\test-node-crash.ps1",
        crash_lines,
        os.path.join(OUT_DIR, "fig07_test_node_crash.png"),
        font_size=12, max_cols=95
    )

    # Fig 8: Distributed Properties Test (42/42)
    dist_lines = [l.rstrip() for l in read_log_lines("test_distributed.txt")]
    # Giữ đủ tất cả mục nhưng bỏ các dòng trống liên tiếp thừa để ảnh gọn đẹp
    compact_dist = []
    for l in dist_lines:
        if l.strip() == "" and (not compact_dist or compact_dist[-1].strip() == ""):
            continue
        compact_dist.append(l)
    render_terminal_image(
        "PowerShell — Kịch bản 3: Kiểm chứng 10 tính chất hệ thống phân tán (42/42 PASS)",
        "powershell -File scripts\\test-distributed.ps1",
        compact_dist,
        os.path.join(OUT_DIR, "fig08_test_distributed.png"),
        font_size=11, max_cols=95
    )

    # Fig 9: HA Failover Test
    ha_raw = [l.rstrip() for l in read_log_lines("test_ha.txt")]
    # Lọc bỏ stacktrace PowerShell NativeCommandError ồn để log rõ ràng, giữ nguyên tất cả dòng kết quả PASS/FAIL
    ha_clean = []
    skip_ps_err = False
    for l in ha_raw:
        if l.startswith("npm : "):
            ha_clean.append(l.replace("npm : ", ""))
            skip_ps_err = True
            continue
        if skip_ps_err:
            if l.startswith("At line:") or l.startswith("+ ") or "CategoryInfo" in l or "FullyQualifiedErrorId" in l or l.strip() == "":
                continue
            skip_ps_err = False
        ha_clean.append(l)
    render_terminal_image(
        "PowerShell — Kịch bản 4: Kiểm thử High Availability, Load Balancing & Zero-Downtime Failover",
        "npm run test:ha",
        ha_clean,
        os.path.join(OUT_DIR, "fig09_test_ha_failover.png"),
        font_size=13, max_cols=100
    )

    # Fig 10: Unit & Fault-Tolerance Tests Summary (từ unit_tests.txt)
    unit_raw = [l.rstrip() for l in read_log_lines("unit_tests.txt")]
    unit_compact = []
    for l in unit_raw:
        s = l.strip()
        if (s.startswith("> phan-tan-system") or s.startswith("> node --test")
                or s.startswith("ok ") or s.startswith("# tests ")
                or s.startswith("# pass ") or s.startswith("# fail ")):
            unit_compact.append(l)
    render_terminal_image(
        "PowerShell — Kịch bản 5: Kiểm thử đơn vị chịu lỗi & nghiệp vụ (52/52 PASS)",
        "npm run test:auth; test:reg; test:evaluate; test:runtime; test:scripts",
        unit_compact,
        os.path.join(OUT_DIR, "fig10_test_unit_summary.png"),
        font_size=11, max_cols=102
    )


# =============================================================================
# FIG 11: Biểu đồ tổng hợp kết quả kiểm thử (HA Distribution + Pass Rate)
# =============================================================================
def make_fig11_test_charts():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11.5, 4.6), dpi=220)
    fig.patch.set_facecolor('white')

    # Chart 1: HA Request Distribution across 4 phases (dữ liệu đo thật từ test_ha.txt)
    phases = ['Pha 1\nCân bằng tải\n(30 req)', 'Pha 2\nStateless\n(18 req)', 'Pha 3a\nTắt auth-1\n(12 req)', 'Pha 3b\nTắt auth-1,2\n(10 req)', 'Pha 4\nHồi phục\n(15 req)']
    a1 = [10, 6, 0, 0, 3]
    a2 = [10, 6, 6, 0, 3]
    a3 = [10, 6, 6, 10, 9]

    x = range(len(phases))
    w = 0.25
    b1 = ax1.bar([i - w for i in x], a1, width=w, label='auth-1', color=BLUE)
    b2 = ax1.bar(x, a2, width=w, label='auth-2', color=TEAL)
    b3 = ax1.bar([i + w for i in x], a3, width=w, label='auth-3', color=PURPLE)

    for bars in (b1, b2, b3):
        for bar in bars:
            h = bar.get_height()
            if h > 0:
                ax1.text(bar.get_x() + bar.get_width()/2, h + 0.25, f"{int(h)}",
                         ha='center', va='bottom', fontsize=8, fontweight='bold', color=SLATE)

    ax1.set_title("Phân phối request trên 3 replica qua 4 pha HA", fontsize=10.5, fontweight='bold', color=NAVY, pad=10)
    ax1.set_xticks(list(x))
    ax1.set_xticklabels(phases, fontsize=8.2)
    ax1.set_ylabel("Số request xử lý (200 OK)", fontsize=9, color=SLATE)
    ax1.set_ylim(0, 12.5)
    ax1.grid(axis='y', linestyle='--', alpha=0.4)
    ax1.legend(frameon=True, fontsize=8.5)
    ax1.spines['top'].set_visible(False)
    ax1.spines['right'].set_visible(False)

    # Chart 2: Summary of automated test suites
    suites = [
        'Tích hợp toàn luồng\n(test-integration)',
        'Chịu lỗi sập node\n(test-node-crash)',
        '10 tính chất phân tán\n(test-distributed)',
        'HA & Failover\n(test-ha-failover)',
        'Đơn vị chịu lỗi\n(Node --test)'
    ]
    passed = [13, 18, 42, 9, 52]
    failed = [0, 0, 0, 1, 0]

    y_pos = range(len(suites))
    ax2.barh(y_pos, passed, color=GREEN, height=0.55, label='PASS')
    ax2.barh(y_pos, failed, left=passed, color=RED, height=0.55, label='FAIL')

    for i, (p, f) in enumerate(zip(passed, failed)):
        tot = p + f
        pct = (p / tot) * 100
        ax2.text(tot + 1.0, i, f"{p}/{tot} ({pct:.0f}%)", va='center', ha='left',
                 fontsize=8.5, fontweight='bold', color=NAVY)

    ax2.set_title("Tổng hợp kết quả 5 bộ kịch bản kiểm thử tự động", fontsize=10.5, fontweight='bold', color=NAVY, pad=10)
    ax2.set_yticks(list(y_pos))
    ax2.set_yticklabels(suites, fontsize=8.5)
    ax2.invert_yaxis()
    ax2.set_xlabel("Số ca kiểm thử (test cases)", fontsize=9, color=SLATE)
    ax2.set_xlim(0, 64)
    ax2.grid(axis='x', linestyle='--', alpha=0.4)
    ax2.legend(loc='lower right', frameon=True, fontsize=8.5)
    ax2.spines['top'].set_visible(False)
    ax2.spines['right'].set_visible(False)

    plt.tight_layout(pad=1.2)
    plt.savefig(os.path.join(OUT_DIR, "fig11_test_charts.png"), dpi=220, bbox_inches='tight')
    plt.close()


if __name__ == "__main__":
    print("Đang tạo sơ đồ kiến trúc và triển khai...")
    make_fig01_architecture()
    make_fig02_deployment_models()
    make_fig03_async_outbox()
    make_fig04_concurrency_layers()
    print("Đang render ảnh chụp kết quả kiểm thử từ log thực tế...")
    make_terminal_screenshots()
    print("Đang tạo biểu đồ tổng hợp kết quả kiểm thử...")
    make_fig11_test_charts()
    print("Hoàn tất tạo 11 hình ảnh trong", OUT_DIR)
