-- ============================================================
-- Shared DB schema init
-- ============================================================
\c shared_db;

CREATE TABLE khoa (
    ma_khoa         VARCHAR(10) PRIMARY KEY,
    ten_khoa        VARCHAR(100) NOT NULL UNIQUE,
    ten_node        VARCHAR(50)  NOT NULL UNIQUE,
    node_endpoint   VARCHAR(255) NOT NULL,
    kafka_topic     VARCHAR(100),
    trang_thai      VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                    CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE sinh_vien (
    ma_sv           VARCHAR(20) PRIMARY KEY,
    ho_ten          VARCHAR(100) NOT NULL,
    ngay_sinh       DATE,
    gioi_tinh       CHAR(1) CHECK (gioi_tinh IN ('M','F')),
    email           VARCHAR(100) NOT NULL UNIQUE,
    so_dien_thoai   VARCHAR(15),
    ma_khoa         VARCHAR(10) NOT NULL REFERENCES khoa(ma_khoa),
    chuyen_nganh    VARCHAR(100),
    khoa_hoc        VARCHAR(10),
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'DANG_HOC'
                    CHECK (trang_thai IN ('DANG_HOC','BAO_LUU','TOT_NGHIEP')),
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP
);
CREATE INDEX idx_sv_khoa ON sinh_vien(ma_khoa);

CREATE TABLE tai_khoan (
    ma_tk           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username        VARCHAR(50) NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,
    ma_sv           VARCHAR(20) UNIQUE REFERENCES sinh_vien(ma_sv),
    vai_tro         VARCHAR(20) NOT NULL
                    CHECK (vai_tro IN ('SINH_VIEN','GIANG_VIEN','ADMIN')),
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                    CHECK (trang_thai IN ('ACTIVE','LOCKED')),
    last_login      TIMESTAMP,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_tk_sv CHECK (vai_tro <> 'SINH_VIEN' OR ma_sv IS NOT NULL)
);

CREATE TABLE danh_muc_mon_hoc (
    ma_mon          VARCHAR(20) PRIMARY KEY,
    ten_mon         VARCHAR(150) NOT NULL,
    so_tin_chi      INT NOT NULL CHECK (so_tin_chi > 0),
    ma_khoa         VARCHAR(10) NOT NULL REFERENCES khoa(ma_khoa),
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                    CHECK (trang_thai IN ('ACTIVE','INACTIVE')),
    synced_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_dmmh_khoa ON danh_muc_mon_hoc(ma_khoa);

CREATE TABLE dieu_kien_tien_quyet (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_mon              VARCHAR(20) NOT NULL REFERENCES danh_muc_mon_hoc(ma_mon),
    ma_mon_tien_quyet   VARCHAR(20) NOT NULL REFERENCES danh_muc_mon_hoc(ma_mon),
    loai                VARCHAR(20) NOT NULL DEFAULT 'TIEN_QUYET'
                        CHECK (loai IN ('TIEN_QUYET','SONG_HANH')),
    diem_toi_thieu      NUMERIC(3,1) NOT NULL DEFAULT 4.0
                        CHECK (diem_toi_thieu >= 0 AND diem_toi_thieu <= 10),
    ghi_chu             TEXT,
    UNIQUE (ma_mon, ma_mon_tien_quyet),
    CHECK (ma_mon <> ma_mon_tien_quyet)
);
CREATE INDEX idx_dktq_ma_mon ON dieu_kien_tien_quyet(ma_mon);

CREATE TABLE ket_qua_hoc_tap (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_sv           VARCHAR(20) NOT NULL REFERENCES sinh_vien(ma_sv),
    ma_mon          VARCHAR(20) NOT NULL REFERENCES danh_muc_mon_hoc(ma_mon),
    ma_lop          VARCHAR(30) NOT NULL,
    hoc_ky          VARCHAR(10) NOT NULL,
    nam_hoc         VARCHAR(10) NOT NULL,
    diem_so         NUMERIC(3,1) CHECK (diem_so IS NULL OR (diem_so >= 0 AND diem_so <= 10)),
    diem_chu        VARCHAR(2),
    trang_thai      VARCHAR(20) NOT NULL
                    CHECK (trang_thai IN ('DAT','KHONG_DAT')),
    nguon_du_lieu   VARCHAR(50) NOT NULL,
    synced_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ma_sv, ma_lop)
);
CREATE INDEX idx_kq_sv_mon ON ket_qua_hoc_tap(ma_sv, ma_mon);
CREATE INDEX idx_kq_sv_mon_cover ON ket_qua_hoc_tap(ma_sv, ma_mon) INCLUDE (diem_so, trang_thai);

CREATE TABLE dot_dang_ky (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    hoc_ky              VARCHAR(10) NOT NULL,
    nam_hoc             VARCHAR(10) NOT NULL,
    thoi_gian_bat_dau   TIMESTAMP NOT NULL,
    thoi_gian_ket_thuc  TIMESTAMP NOT NULL,
    trang_thai          VARCHAR(20) NOT NULL DEFAULT 'CHUA_MO'
                        CHECK (trang_thai IN ('CHUA_MO','DANG_MO','DA_DONG')),
    ghi_chu             TEXT,
    UNIQUE (hoc_ky, nam_hoc),
    CHECK (thoi_gian_ket_thuc > thoi_gian_bat_dau)
);

CREATE TABLE giao_dich_dang_ky (
    ma_gd           UUID PRIMARY KEY,
    ma_sv           VARCHAR(20) NOT NULL REFERENCES sinh_vien(ma_sv),
    ma_lop          VARCHAR(30) NOT NULL,
    ma_khoa         VARCHAR(10) NOT NULL REFERENCES khoa(ma_khoa),
    ma_mon          VARCHAR(20) NOT NULL REFERENCES danh_muc_mon_hoc(ma_mon),
    phuong_thuc     VARCHAR(10) NOT NULL
                    CHECK (phuong_thuc IN ('LOCAL','2PC','SAGA')),
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','PREPARING','PREPARED',
                                          'COMMITTING','COMMITTED','ABORTING',
                                          'ABORTED','COMPLETED','FAILED')),
    so_lan_thu      INT NOT NULL DEFAULT 0 CHECK (so_lan_thu >= 0),
    error_message   TEXT,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP,
    completed_at    TIMESTAMP
);
CREATE INDEX idx_gd_sv ON giao_dich_dang_ky(ma_sv);
CREATE INDEX idx_gd_trangthai ON giao_dich_dang_ky(trang_thai);
CREATE INDEX idx_gd_lop ON giao_dich_dang_ky(ma_lop);

CREATE TABLE chi_tiet_giao_dich (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_gd             UUID NOT NULL REFERENCES giao_dich_dang_ky(ma_gd),
    buoc              INT NOT NULL CHECK (buoc > 0),
    ten_buoc          VARCHAR(50) NOT NULL,
    node_thuc_hien    VARCHAR(50) NOT NULL,
    trang_thai        VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                      CHECK (trang_thai IN ('PENDING','SUCCESS','FAILED')),
    request_payload   JSONB,
    response_payload  JSONB,
    thoi_gian         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ma_gd, buoc)
);

-- Read-model đăng ký (Sync Service ghi từ Kafka)
CREATE TABLE dang_ky_hoc_phan (
    ma_sv           VARCHAR(20) NOT NULL,
    ma_lhp          VARCHAR(30) NOT NULL,
    ma_mon          VARCHAR(20),
    ma_khoa         VARCHAR(10),
    hoc_ky          VARCHAR(10),
    nam_hoc         VARCHAR(10),
    ngay_dang_ky    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','CONFIRMED','CANCELLED')),
    thoi_gian_huy   TIMESTAMP,
    source_node     VARCHAR(50),
    last_event_id   BIGINT,
    synced_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (ma_sv, ma_lhp)
);
CREATE UNIQUE INDEX uq_shared_dang_ky_sv_lhp ON dang_ky_hoc_phan (ma_sv, ma_lhp);
CREATE INDEX idx_shared_dk_sv ON dang_ky_hoc_phan (ma_sv);
CREATE INDEX idx_shared_dk_lhp ON dang_ky_hoc_phan (ma_lhp);
CREATE INDEX idx_shared_dk_trang_thai ON dang_ky_hoc_phan (trang_thai);
CREATE INDEX idx_shared_dk_synced_at ON dang_ky_hoc_phan (synced_at);

CREATE TABLE processed_event (
    nguon_node    VARCHAR(50) NOT NULL,
    event_id      BIGINT NOT NULL,
    consumer      VARCHAR(50) NOT NULL,
    processed_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (nguon_node, event_id, consumer)
);

-- DLQ
CREATE TABLE dead_letter_event (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_topic      VARCHAR(200) NOT NULL,
    source_partition  INT,
    source_offset     BIGINT,
    dlq_topic         VARCHAR(200) NOT NULL,
    consumer          VARCHAR(100) NOT NULL,
    event_id          BIGINT,
    source_node       VARCHAR(50),
    ma_sv             VARCHAR(20),
    ma_lhp            VARCHAR(30),
    event_type        VARCHAR(50),
    reason            VARCHAR(50) NOT NULL
                      CHECK (reason IN ('INVALID_JSON','INVALID_EVENT','NON_RETRYABLE','MAX_RETRIES')),
    error_message     TEXT,
    attempts          INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    payload           JSONB,
    failed_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    replayed_at       TIMESTAMP,
    UNIQUE (source_topic, source_partition, source_offset, consumer)
);
CREATE INDEX idx_dlq_failed_at ON dead_letter_event(failed_at DESC);
CREATE INDEX idx_dlq_source_topic ON dead_letter_event(source_topic);
CREATE INDEX idx_dlq_ma_sv ON dead_letter_event(ma_sv);
CREATE INDEX idx_dlq_reason ON dead_letter_event(reason);

CREATE VIEW dlq_stats AS
SELECT source_topic, dlq_topic, reason,
       COUNT(*)::bigint AS so_event,
       MIN(failed_at) AS cu_nhat,
       MAX(failed_at) AS moi_nhat
FROM dead_letter_event
GROUP BY source_topic, dlq_topic, reason;

-- Seed data
INSERT INTO khoa (ma_khoa, ten_khoa, ten_node, node_endpoint, kafka_topic, trang_thai)
VALUES
  ('CNTT', 'Công nghệ thông tin', 'node_cntt', 'http://node-cntt:3001', 'node-cntt-events', 'ACTIVE'),
  ('KT',   'Kinh tế',             'node_kt',   'http://node-kt:3002',   'node-kt-events',   'ACTIVE'),
  ('CK',   'Cơ khí',              'node_ck',   'http://node-ck:3003',   'node-ck-events',   'ACTIVE')
ON CONFLICT DO NOTHING;

INSERT INTO sinh_vien (ma_sv, ho_ten, ngay_sinh, gioi_tinh, email, so_dien_thoai, ma_khoa, chuyen_nganh, khoa_hoc, trang_thai)
VALUES
  ('SV001', 'Nguyen Van A', '2003-01-15', 'M', 'sv001@example.edu.vn', '0901111111', 'CNTT', 'KHMT', 'K2025', 'DANG_HOC'),
  ('SV002', 'Tran Thi B',   '2003-05-20', 'F', 'sv002@example.edu.vn', '0902222222', 'KT',   'KTH',  'K2025', 'DANG_HOC'),
  ('SV003', 'Le Van C',     '2002-11-08', 'M', 'sv003@example.edu.vn', '0903333333', 'CK',   'CDT',  'K2024', 'DANG_HOC')
ON CONFLICT DO NOTHING;

INSERT INTO danh_muc_mon_hoc (ma_mon, ten_mon, so_tin_chi, ma_khoa, trang_thai)
VALUES
  ('CNTT101', 'Lap trinh co ban',    3, 'CNTT', 'ACTIVE'),
  ('CNTT102', 'Cau truc du lieu',    4, 'CNTT', 'ACTIVE'),
  ('KT101',   'Kinh te vi mo',       3, 'KT',   'ACTIVE'),
  ('CK101',   'Co hoc ky thuat',     3, 'CK',   'ACTIVE')
ON CONFLICT DO NOTHING;

INSERT INTO dieu_kien_tien_quyet (ma_mon, ma_mon_tien_quyet, loai, diem_toi_thieu, ghi_chu)
VALUES ('CNTT102', 'CNTT101', 'TIEN_QUYET', 4.0, 'Phai hoan thanh CNTT101 >= 4.0')
ON CONFLICT DO NOTHING;

INSERT INTO dot_dang_ky (hoc_ky, nam_hoc, thoi_gian_bat_dau, thoi_gian_ket_thuc, trang_thai, ghi_chu)
VALUES ('HK1', '2026-2027', '2026-08-01 08:00:00', '2027-12-15 17:00:00', 'DANG_MO', 'Dot dang ky HK1')
ON CONFLICT DO NOTHING;

-- Password: 123456 (bcrypt hash)
INSERT INTO tai_khoan (username, password_hash, ma_sv, vai_tro, trang_thai) VALUES
  ('admin', '$2b$10$3Lsha1p/XBzN7/q/OcGwFO/qZFPvDlt3h9MUFkZUacjND62PcyKnO', NULL, 'ADMIN', 'ACTIVE'),
  ('sv001', '$2b$10$3Lsha1p/XBzN7/q/OcGwFO/qZFPvDlt3h9MUFkZUacjND62PcyKnO', 'SV001', 'SINH_VIEN', 'ACTIVE'),
  ('sv002', '$2b$10$3Lsha1p/XBzN7/q/OcGwFO/qZFPvDlt3h9MUFkZUacjND62PcyKnO', 'SV002', 'SINH_VIEN', 'ACTIVE'),
  ('sv003', '$2b$10$3Lsha1p/XBzN7/q/OcGwFO/qZFPvDlt3h9MUFkZUacjND62PcyKnO', 'SV003', 'SINH_VIEN', 'ACTIVE'),
  ('gv001', '$2b$10$3Lsha1p/XBzN7/q/OcGwFO/qZFPvDlt3h9MUFkZUacjND62PcyKnO', NULL, 'GIANG_VIEN', 'ACTIVE')
ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;
