-- ============================================================
-- Node DB schema template - chạy trên mỗi node DB (CNTT, KT, CK)
-- Script này tạo cùng schema trên cả 3 database node
-- ============================================================

-- ==================== NODE CNTT ====================
\c node_cntt;

CREATE TABLE giang_vien (
    ma_gv       VARCHAR(20) PRIMARY KEY,
    ho_ten      VARCHAR(100) NOT NULL,
    email       VARCHAR(100) NOT NULL UNIQUE,
    hoc_vi      VARCHAR(50),
    ma_khoa     VARCHAR(10) NOT NULL,
    trang_thai  VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE mon_hoc (
    ma_mon       VARCHAR(20) PRIMARY KEY,
    ten_mon      VARCHAR(150) NOT NULL,
    so_tin_chi   INT NOT NULL CHECK (so_tin_chi > 0),
    loai_mon     VARCHAR(20) NOT NULL
                 CHECK (loai_mon IN ('BAT_BUOC','TU_CHON','DAI_CUONG')),
    ma_khoa      VARCHAR(10) NOT NULL,
    mo_ta        TEXT,
    trang_thai   VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                 CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE lop_hoc_phan (
    ma_lop              VARCHAR(30) PRIMARY KEY,
    ma_mon              VARCHAR(20) NOT NULL REFERENCES mon_hoc(ma_mon),
    ma_khoa             VARCHAR(10) NOT NULL,
    ma_gv               VARCHAR(20) NOT NULL REFERENCES giang_vien(ma_gv),
    hoc_ky              VARCHAR(10) NOT NULL,
    nam_hoc             VARCHAR(10) NOT NULL,
    si_so_toi_da        INT NOT NULL CHECK (si_so_toi_da > 0),
    si_so_da_dang_ky    INT NOT NULL DEFAULT 0 CHECK (si_so_da_dang_ky >= 0),
    si_so_con_lai       INT NOT NULL CHECK (si_so_con_lai >= 0),
    phong_hoc           VARCHAR(50),
    trang_thai          VARCHAR(20) NOT NULL DEFAULT 'MO'
                        CHECK (trang_thai IN ('MO','DONG','HUY')),
    version             INT NOT NULL DEFAULT 0,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMP,
    CONSTRAINT chk_slot CHECK (si_so_da_dang_ky + si_so_con_lai = si_so_toi_da)
);

CREATE TABLE lich_hoc (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_lop          VARCHAR(30) NOT NULL REFERENCES lop_hoc_phan(ma_lop),
    thu             INT NOT NULL CHECK (thu BETWEEN 2 AND 8),
    tiet_bat_dau    INT NOT NULL CHECK (tiet_bat_dau BETWEEN 1 AND 12),
    tiet_ket_thuc   INT NOT NULL CHECK (tiet_ket_thuc BETWEEN 1 AND 12),
    phong_hoc       VARCHAR(50),
    CONSTRAINT chk_tiet CHECK (tiet_ket_thuc >= tiet_bat_dau),
    UNIQUE (ma_lop, thu, tiet_bat_dau)
);

CREATE TABLE dang_ky_hoc_phan (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_gd             UUID NOT NULL UNIQUE,
    ma_sv             VARCHAR(20) NOT NULL,
    ma_lop            VARCHAR(30) NOT NULL REFERENCES lop_hoc_phan(ma_lop),
    hoc_ky            VARCHAR(10) NOT NULL,
    nam_hoc           VARCHAR(10) NOT NULL,
    trang_thai        VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                      CHECK (trang_thai IN ('PENDING','CONFIRMED','CANCELLED')),
    han_giu_cho       TIMESTAMP,
    thoi_gian_dang_ky TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    thoi_gian_huy     TIMESTAMP
);
CREATE INDEX idx_dk_lop ON dang_ky_hoc_phan(ma_lop);
CREATE INDEX idx_dk_sv ON dang_ky_hoc_phan(ma_sv);

CREATE TABLE outbox_event (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    aggregate_type  VARCHAR(50) NOT NULL,
    aggregate_id    VARCHAR(50) NOT NULL,
    event_type      VARCHAR(50) NOT NULL,
    payload         JSONB NOT NULL,
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','SENT','FAILED')),
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         TIMESTAMP
);
CREATE INDEX idx_outbox_status_created ON outbox_event(trang_thai, created_at);

-- Concurrency safety migration
CREATE UNIQUE INDEX IF NOT EXISTS uq_dang_ky_active_sv_lop
    ON dang_ky_hoc_phan (ma_sv, ma_lop) WHERE trang_thai IN ('PENDING','CONFIRMED');

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_no_oversell' AND conrelid = 'lop_hoc_phan'::regclass) THEN
        ALTER TABLE lop_hoc_phan ADD CONSTRAINT chk_no_oversell CHECK (si_so_da_dang_ky <= si_so_toi_da);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION enforce_lop_slot_bounds() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.si_so_da_dang_ky > NEW.si_so_toi_da THEN
        RAISE EXCEPTION 'OVERSOLD: lop % da dang ky % > toi da %', NEW.ma_lop, NEW.si_so_da_dang_ky, NEW.si_so_toi_da USING ERRCODE = '23514';
    END IF;
    IF NEW.si_so_da_dang_ky < 0 OR NEW.si_so_con_lai < 0 THEN
        RAISE EXCEPTION 'INVALID_SLOT: lop % co si so am', NEW.ma_lop USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lop_slot_bounds ON lop_hoc_phan;
CREATE TRIGGER trg_lop_slot_bounds BEFORE UPDATE ON lop_hoc_phan FOR EACH ROW EXECUTE FUNCTION enforce_lop_slot_bounds();

CREATE INDEX IF NOT EXISTS idx_dk_sv_active ON dang_ky_hoc_phan (ma_sv) WHERE trang_thai IN ('PENDING','CONFIRMED');
CREATE INDEX IF NOT EXISTS idx_dk_pending_het_han ON dang_ky_hoc_phan(han_giu_cho) WHERE trang_thai = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_outbox_aggregate ON outbox_event(aggregate_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_outbox_sent_at ON outbox_event(sent_at) WHERE trang_thai = 'SENT';

-- Seed CNTT
INSERT INTO giang_vien (ma_gv, ho_ten, email, hoc_vi, ma_khoa, trang_thai) VALUES
  ('GV_CNTT_001', 'TS. Nguyen Van An', 'an@cntt.edu.vn', 'TS', 'CNTT', 'ACTIVE'),
  ('GV_CNTT_002', 'ThS. Tran Thi Binh', 'binh@cntt.edu.vn', 'ThS', 'CNTT', 'ACTIVE')
ON CONFLICT DO NOTHING;

INSERT INTO mon_hoc (ma_mon, ten_mon, so_tin_chi, loai_mon, ma_khoa, trang_thai) VALUES
  ('CNTT101', 'Lap trinh Web', 3, 'BAT_BUOC', 'CNTT', 'ACTIVE'),
  ('CNTT102', 'Co so du lieu', 3, 'BAT_BUOC', 'CNTT', 'ACTIVE')
ON CONFLICT DO NOTHING;

INSERT INTO lop_hoc_phan (ma_lop, ma_mon, ma_khoa, ma_gv, hoc_ky, nam_hoc, si_so_toi_da, si_so_da_dang_ky, si_so_con_lai, phong_hoc, trang_thai) VALUES
  ('LHP_CNTT_01', 'CNTT101', 'CNTT', 'GV_CNTT_001', 'HK1', '2026-2027', 50, 0, 50, 'A101', 'MO'),
  ('LHP_CNTT_02', 'CNTT102', 'CNTT', 'GV_CNTT_002', 'HK1', '2026-2027', 50, 0, 50, 'A102', 'MO')
ON CONFLICT DO NOTHING;

INSERT INTO lich_hoc (ma_lop, thu, tiet_bat_dau, tiet_ket_thuc, phong_hoc) VALUES
  ('LHP_CNTT_01', 2, 1, 3, 'A101'),
  ('LHP_CNTT_02', 3, 4, 6, 'A102')
ON CONFLICT DO NOTHING;

-- ==================== NODE KT ====================
\c node_kt;

CREATE TABLE giang_vien (
    ma_gv       VARCHAR(20) PRIMARY KEY,
    ho_ten      VARCHAR(100) NOT NULL,
    email       VARCHAR(100) NOT NULL UNIQUE,
    hoc_vi      VARCHAR(50),
    ma_khoa     VARCHAR(10) NOT NULL,
    trang_thai  VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE mon_hoc (
    ma_mon       VARCHAR(20) PRIMARY KEY,
    ten_mon      VARCHAR(150) NOT NULL,
    so_tin_chi   INT NOT NULL CHECK (so_tin_chi > 0),
    loai_mon     VARCHAR(20) NOT NULL
                 CHECK (loai_mon IN ('BAT_BUOC','TU_CHON','DAI_CUONG')),
    ma_khoa      VARCHAR(10) NOT NULL,
    mo_ta        TEXT,
    trang_thai   VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                 CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE lop_hoc_phan (
    ma_lop              VARCHAR(30) PRIMARY KEY,
    ma_mon              VARCHAR(20) NOT NULL REFERENCES mon_hoc(ma_mon),
    ma_khoa             VARCHAR(10) NOT NULL,
    ma_gv               VARCHAR(20) NOT NULL REFERENCES giang_vien(ma_gv),
    hoc_ky              VARCHAR(10) NOT NULL,
    nam_hoc             VARCHAR(10) NOT NULL,
    si_so_toi_da        INT NOT NULL CHECK (si_so_toi_da > 0),
    si_so_da_dang_ky    INT NOT NULL DEFAULT 0 CHECK (si_so_da_dang_ky >= 0),
    si_so_con_lai       INT NOT NULL CHECK (si_so_con_lai >= 0),
    phong_hoc           VARCHAR(50),
    trang_thai          VARCHAR(20) NOT NULL DEFAULT 'MO'
                        CHECK (trang_thai IN ('MO','DONG','HUY')),
    version             INT NOT NULL DEFAULT 0,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMP,
    CONSTRAINT chk_slot CHECK (si_so_da_dang_ky + si_so_con_lai = si_so_toi_da)
);

CREATE TABLE lich_hoc (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_lop          VARCHAR(30) NOT NULL REFERENCES lop_hoc_phan(ma_lop),
    thu             INT NOT NULL CHECK (thu BETWEEN 2 AND 8),
    tiet_bat_dau    INT NOT NULL CHECK (tiet_bat_dau BETWEEN 1 AND 12),
    tiet_ket_thuc   INT NOT NULL CHECK (tiet_ket_thuc BETWEEN 1 AND 12),
    phong_hoc       VARCHAR(50),
    CONSTRAINT chk_tiet CHECK (tiet_ket_thuc >= tiet_bat_dau),
    UNIQUE (ma_lop, thu, tiet_bat_dau)
);

CREATE TABLE dang_ky_hoc_phan (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_gd             UUID NOT NULL UNIQUE,
    ma_sv             VARCHAR(20) NOT NULL,
    ma_lop            VARCHAR(30) NOT NULL REFERENCES lop_hoc_phan(ma_lop),
    hoc_ky            VARCHAR(10) NOT NULL,
    nam_hoc           VARCHAR(10) NOT NULL,
    trang_thai        VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                      CHECK (trang_thai IN ('PENDING','CONFIRMED','CANCELLED')),
    han_giu_cho       TIMESTAMP,
    thoi_gian_dang_ky TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    thoi_gian_huy     TIMESTAMP
);
CREATE INDEX idx_dk_lop ON dang_ky_hoc_phan(ma_lop);
CREATE INDEX idx_dk_sv ON dang_ky_hoc_phan(ma_sv);

CREATE TABLE outbox_event (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    aggregate_type  VARCHAR(50) NOT NULL,
    aggregate_id    VARCHAR(50) NOT NULL,
    event_type      VARCHAR(50) NOT NULL,
    payload         JSONB NOT NULL,
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','SENT','FAILED')),
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         TIMESTAMP
);
CREATE INDEX idx_outbox_status_created ON outbox_event(trang_thai, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dang_ky_active_sv_lop ON dang_ky_hoc_phan (ma_sv, ma_lop) WHERE trang_thai IN ('PENDING','CONFIRMED');
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_no_oversell' AND conrelid = 'lop_hoc_phan'::regclass) THEN
        ALTER TABLE lop_hoc_phan ADD CONSTRAINT chk_no_oversell CHECK (si_so_da_dang_ky <= si_so_toi_da);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION enforce_lop_slot_bounds() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.si_so_da_dang_ky > NEW.si_so_toi_da THEN RAISE EXCEPTION 'OVERSOLD' USING ERRCODE = '23514'; END IF;
    IF NEW.si_so_da_dang_ky < 0 OR NEW.si_so_con_lai < 0 THEN RAISE EXCEPTION 'INVALID_SLOT' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_lop_slot_bounds ON lop_hoc_phan;
CREATE TRIGGER trg_lop_slot_bounds BEFORE UPDATE ON lop_hoc_phan FOR EACH ROW EXECUTE FUNCTION enforce_lop_slot_bounds();
CREATE INDEX IF NOT EXISTS idx_dk_sv_active ON dang_ky_hoc_phan (ma_sv) WHERE trang_thai IN ('PENDING','CONFIRMED');
CREATE INDEX IF NOT EXISTS idx_dk_pending_het_han ON dang_ky_hoc_phan(han_giu_cho) WHERE trang_thai = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_outbox_aggregate ON outbox_event(aggregate_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_outbox_sent_at ON outbox_event(sent_at) WHERE trang_thai = 'SENT';

INSERT INTO giang_vien VALUES ('GV_KT_001', 'TS. Le Van Cuong', 'cuong@kt.edu.vn', 'TS', 'KT', 'ACTIVE') ON CONFLICT DO NOTHING;
INSERT INTO mon_hoc VALUES ('KT101', 'Kinh te vi mo', 3, 'BAT_BUOC', 'KT', NULL, 'ACTIVE') ON CONFLICT DO NOTHING;
INSERT INTO lop_hoc_phan VALUES ('LHP_KT_01', 'KT101', 'KT', 'GV_KT_001', 'HK1', '2026-2027', 40, 0, 40, 'B201', 'MO', 0, CURRENT_TIMESTAMP, NULL) ON CONFLICT DO NOTHING;
INSERT INTO lich_hoc (ma_lop, thu, tiet_bat_dau, tiet_ket_thuc, phong_hoc) VALUES ('LHP_KT_01', 4, 1, 3, 'B201') ON CONFLICT DO NOTHING;

-- ==================== NODE CK ====================
\c node_ck;

CREATE TABLE giang_vien (
    ma_gv       VARCHAR(20) PRIMARY KEY,
    ho_ten      VARCHAR(100) NOT NULL,
    email       VARCHAR(100) NOT NULL UNIQUE,
    hoc_vi      VARCHAR(50),
    ma_khoa     VARCHAR(10) NOT NULL,
    trang_thai  VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE mon_hoc (
    ma_mon       VARCHAR(20) PRIMARY KEY,
    ten_mon      VARCHAR(150) NOT NULL,
    so_tin_chi   INT NOT NULL CHECK (so_tin_chi > 0),
    loai_mon     VARCHAR(20) NOT NULL
                 CHECK (loai_mon IN ('BAT_BUOC','TU_CHON','DAI_CUONG')),
    ma_khoa      VARCHAR(10) NOT NULL,
    mo_ta        TEXT,
    trang_thai   VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                 CHECK (trang_thai IN ('ACTIVE','INACTIVE'))
);

CREATE TABLE lop_hoc_phan (
    ma_lop              VARCHAR(30) PRIMARY KEY,
    ma_mon              VARCHAR(20) NOT NULL REFERENCES mon_hoc(ma_mon),
    ma_khoa             VARCHAR(10) NOT NULL,
    ma_gv               VARCHAR(20) NOT NULL REFERENCES giang_vien(ma_gv),
    hoc_ky              VARCHAR(10) NOT NULL,
    nam_hoc             VARCHAR(10) NOT NULL,
    si_so_toi_da        INT NOT NULL CHECK (si_so_toi_da > 0),
    si_so_da_dang_ky    INT NOT NULL DEFAULT 0 CHECK (si_so_da_dang_ky >= 0),
    si_so_con_lai       INT NOT NULL CHECK (si_so_con_lai >= 0),
    phong_hoc           VARCHAR(50),
    trang_thai          VARCHAR(20) NOT NULL DEFAULT 'MO'
                        CHECK (trang_thai IN ('MO','DONG','HUY')),
    version             INT NOT NULL DEFAULT 0,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMP,
    CONSTRAINT chk_slot CHECK (si_so_da_dang_ky + si_so_con_lai = si_so_toi_da)
);

CREATE TABLE lich_hoc (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_lop          VARCHAR(30) NOT NULL REFERENCES lop_hoc_phan(ma_lop),
    thu             INT NOT NULL CHECK (thu BETWEEN 2 AND 8),
    tiet_bat_dau    INT NOT NULL CHECK (tiet_bat_dau BETWEEN 1 AND 12),
    tiet_ket_thuc   INT NOT NULL CHECK (tiet_ket_thuc BETWEEN 1 AND 12),
    phong_hoc       VARCHAR(50),
    CONSTRAINT chk_tiet CHECK (tiet_ket_thuc >= tiet_bat_dau),
    UNIQUE (ma_lop, thu, tiet_bat_dau)
);

CREATE TABLE dang_ky_hoc_phan (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ma_gd             UUID NOT NULL UNIQUE,
    ma_sv             VARCHAR(20) NOT NULL,
    ma_lop            VARCHAR(30) NOT NULL REFERENCES lop_hoc_phan(ma_lop),
    hoc_ky            VARCHAR(10) NOT NULL,
    nam_hoc           VARCHAR(10) NOT NULL,
    trang_thai        VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                      CHECK (trang_thai IN ('PENDING','CONFIRMED','CANCELLED')),
    han_giu_cho       TIMESTAMP,
    thoi_gian_dang_ky TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    thoi_gian_huy     TIMESTAMP
);
CREATE INDEX idx_dk_lop ON dang_ky_hoc_phan(ma_lop);
CREATE INDEX idx_dk_sv ON dang_ky_hoc_phan(ma_sv);

CREATE TABLE outbox_event (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    aggregate_type  VARCHAR(50) NOT NULL,
    aggregate_id    VARCHAR(50) NOT NULL,
    event_type      VARCHAR(50) NOT NULL,
    payload         JSONB NOT NULL,
    trang_thai      VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (trang_thai IN ('PENDING','SENT','FAILED')),
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         TIMESTAMP
);
CREATE INDEX idx_outbox_status_created ON outbox_event(trang_thai, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dang_ky_active_sv_lop ON dang_ky_hoc_phan (ma_sv, ma_lop) WHERE trang_thai IN ('PENDING','CONFIRMED');
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_no_oversell' AND conrelid = 'lop_hoc_phan'::regclass) THEN
        ALTER TABLE lop_hoc_phan ADD CONSTRAINT chk_no_oversell CHECK (si_so_da_dang_ky <= si_so_toi_da);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION enforce_lop_slot_bounds() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.si_so_da_dang_ky > NEW.si_so_toi_da THEN RAISE EXCEPTION 'OVERSOLD' USING ERRCODE = '23514'; END IF;
    IF NEW.si_so_da_dang_ky < 0 OR NEW.si_so_con_lai < 0 THEN RAISE EXCEPTION 'INVALID_SLOT' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_lop_slot_bounds ON lop_hoc_phan;
CREATE TRIGGER trg_lop_slot_bounds BEFORE UPDATE ON lop_hoc_phan FOR EACH ROW EXECUTE FUNCTION enforce_lop_slot_bounds();
CREATE INDEX IF NOT EXISTS idx_dk_sv_active ON dang_ky_hoc_phan (ma_sv) WHERE trang_thai IN ('PENDING','CONFIRMED');
CREATE INDEX IF NOT EXISTS idx_dk_pending_het_han ON dang_ky_hoc_phan(han_giu_cho) WHERE trang_thai = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_outbox_aggregate ON outbox_event(aggregate_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_outbox_sent_at ON outbox_event(sent_at) WHERE trang_thai = 'SENT';

INSERT INTO giang_vien VALUES ('GV_CK_001', 'PGS. Pham Van Dung', 'dung@ck.edu.vn', 'PGS', 'CK', 'ACTIVE') ON CONFLICT DO NOTHING;
INSERT INTO mon_hoc VALUES ('CK101', 'Co hoc ly thuyet', 3, 'BAT_BUOC', 'CK', NULL, 'ACTIVE') ON CONFLICT DO NOTHING;
INSERT INTO lop_hoc_phan VALUES ('LHP_CK_01', 'CK101', 'CK', 'GV_CK_001', 'HK1', '2026-2027', 30, 0, 30, 'C301', 'MO', 0, CURRENT_TIMESTAMP, NULL) ON CONFLICT DO NOTHING;
INSERT INTO lich_hoc (ma_lop, thu, tiet_bat_dau, tiet_ket_thuc, phong_hoc) VALUES ('LHP_CK_01', 5, 7, 9, 'C301') ON CONFLICT DO NOTHING;
