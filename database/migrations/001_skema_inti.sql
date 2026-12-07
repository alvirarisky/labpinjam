-- =====================================================================
-- LabPinjam :: Migration 001 - Skema inti (4 entitas ERD)
-- Target  : PostgreSQL 14+
-- Sumber  : Kamus data (Tabel 13 laporan UAS) + struktur localStorage
--           "labpinjam-v1" di LabPinjam_Final.html
-- Entitas : pengguna, barang, peminjaman, detail_peminjaman
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- Tipe enumerasi
-- ---------------------------------------------------------------------
CREATE TYPE peran_pengguna AS ENUM ('admin', 'peminjam');

-- "Terlambat" sengaja TIDAK disimpan: dihitung dari tanggal
-- (status = 'Disetujui' AND tgl_kembali_rencana < CURRENT_DATE).
CREATE TYPE status_peminjaman AS ENUM
  ('Menunggu', 'Disetujui', 'Ditolak', 'Dibatalkan', 'Dikembalikan');

CREATE TYPE kondisi_barang AS ENUM
  ('Baik', 'Rusak ringan', 'Rusak berat', 'Hilang');

-- ---------------------------------------------------------------------
-- PENGGUNA  (localStorage: db.pengguna[])
-- ---------------------------------------------------------------------
CREATE TABLE pengguna (
  id_pengguna    VARCHAR(10)    PRIMARY KEY,
  username       VARCHAR(30)    NOT NULL,
  password_hash  VARCHAR(255)   NOT NULL,          -- bcrypt, bukan teks asli
  nama           VARCHAR(100)   NOT NULL,
  nomor_induk    VARCHAR(30)    NOT NULL,          -- NIM / NIP
  peran          peran_pengguna NOT NULL DEFAULT 'peminjam',
  dibuat_pada    TIMESTAMPTZ    NOT NULL DEFAULT now(),

  CONSTRAINT pengguna_id_format      CHECK (id_pengguna ~ '^U[0-9]{3,9}$'),
  CONSTRAINT pengguna_username_uniq  UNIQUE (username),
  CONSTRAINT pengguna_username_valid CHECK (username ~ '^[a-z0-9_.]{3,30}$'),
  CONSTRAINT pengguna_nomor_uniq     UNIQUE (nomor_induk),
  CONSTRAINT pengguna_nama_isi       CHECK (btrim(nama) <> ''),
  CONSTRAINT pengguna_hash_bcrypt    CHECK (password_hash ~ '^\$2[abxy]\$[0-9]{2}\$.{53}$')
);

-- ---------------------------------------------------------------------
-- BARANG  (localStorage: db.barang[])
-- ---------------------------------------------------------------------
CREATE TABLE barang (
  kode_barang    VARCHAR(7)     PRIMARY KEY,
  nama_barang    VARCHAR(100)   NOT NULL,
  kategori       VARCHAR(50)    NOT NULL,
  lokasi         VARCHAR(50)    NOT NULL,
  stok_total     INTEGER        NOT NULL,
  stok_tersedia  INTEGER        NOT NULL,
  kondisi        kondisi_barang NOT NULL DEFAULT 'Baik',   -- ada di prototipe
  aktif          BOOLEAN        NOT NULL DEFAULT TRUE,     -- hapus = soft delete
  dibuat_pada    TIMESTAMPTZ    NOT NULL DEFAULT now(),
  diubah_pada    TIMESTAMPTZ    NOT NULL DEFAULT now(),

  CONSTRAINT barang_kode_format   CHECK (kode_barang ~ '^BRG-[0-9]{3}$'),      -- FR-02
  CONSTRAINT barang_nama_isi      CHECK (btrim(nama_barang) <> ''),
  CONSTRAINT barang_kategori_isi  CHECK (btrim(kategori) <> ''),
  CONSTRAINT barang_lokasi_isi    CHECK (btrim(lokasi) <> ''),
  CONSTRAINT barang_stok_total    CHECK (stok_total >= 0),                     -- FR-02
  CONSTRAINT barang_stok_valid    CHECK (stok_tersedia BETWEEN 0 AND stok_total) -- NFR-04
);

CREATE INDEX barang_kategori_idx ON barang (kategori) WHERE aktif;
CREATE INDEX barang_nama_idx     ON barang (lower(nama_barang)) WHERE aktif;

-- ---------------------------------------------------------------------
-- PEMINJAMAN  (localStorage: db.peminjaman[]; db.seq -> sequence)
-- ---------------------------------------------------------------------
CREATE SEQUENCE peminjaman_seq START 1 MAXVALUE 9999;

CREATE TABLE peminjaman (
  id_peminjaman        VARCHAR(8)  PRIMARY KEY
                       DEFAULT 'PJM-' || lpad(nextval('peminjaman_seq')::text, 4, '0'),
  id_pengguna          VARCHAR(10) NOT NULL
                       REFERENCES pengguna (id_pengguna)
                       ON UPDATE CASCADE ON DELETE RESTRICT,
  tgl_pengajuan        DATE        NOT NULL DEFAULT CURRENT_DATE,
  tgl_pinjam           DATE        NOT NULL,
  tgl_kembali_rencana  DATE        NOT NULL,
  tgl_dikembalikan     DATE,
  keperluan            TEXT        NOT NULL,
  status               status_peminjaman NOT NULL DEFAULT 'Menunggu',
  catatan_admin        TEXT,
  diproses_oleh        VARCHAR(10)
                       REFERENCES pengguna (id_pengguna)
                       ON UPDATE CASCADE ON DELETE RESTRICT,

  CONSTRAINT peminjaman_id_format   CHECK (id_peminjaman ~ '^PJM-[0-9]{4}$'),
  -- FR-04: tanggal logis dan maksimal 14 hari
  CONSTRAINT peminjaman_tgl_urut    CHECK (tgl_kembali_rencana >= tgl_pinjam),
  CONSTRAINT peminjaman_maks_14     CHECK (tgl_kembali_rencana - tgl_pinjam <= 14),
  CONSTRAINT peminjaman_tgl_ajuan   CHECK (tgl_pinjam >= tgl_pengajuan),
  -- FR-04: keperluan minimal 10 karakter
  CONSTRAINT peminjaman_keperluan   CHECK (char_length(btrim(keperluan)) >= 10),
  -- FR-05: penolakan wajib beralasan
  CONSTRAINT peminjaman_alasan_tolak
    CHECK (status <> 'Ditolak' OR char_length(btrim(coalesce(catatan_admin, ''))) > 0),
  -- Yang sudah diproses laboran wajib punya diproses_oleh, yang belum harus NULL
  CONSTRAINT peminjaman_diproses
    CHECK ((status IN ('Disetujui', 'Ditolak', 'Dikembalikan')) = (diproses_oleh IS NOT NULL)),
  -- FR-06: tanggal dikembalikan terisi hanya saat status Dikembalikan
  CONSTRAINT peminjaman_tgl_kembali_isi
    CHECK ((status = 'Dikembalikan') = (tgl_dikembalikan IS NOT NULL)),
  CONSTRAINT peminjaman_tgl_kembali_valid
    CHECK (tgl_dikembalikan IS NULL OR tgl_dikembalikan >= tgl_pengajuan)
);

ALTER SEQUENCE peminjaman_seq OWNED BY peminjaman.id_peminjaman;

CREATE INDEX peminjaman_pengguna_idx ON peminjaman (id_pengguna, tgl_pengajuan DESC); -- FR-07
CREATE INDEX peminjaman_status_idx   ON peminjaman (status);                          -- FR-08 filter
CREATE INDEX peminjaman_diproses_idx ON peminjaman (diproses_oleh);
CREATE INDEX peminjaman_jatuh_tempo_idx ON peminjaman (tgl_kembali_rencana)
  WHERE status = 'Disetujui';                                                         -- FR-08 terlambat

-- ---------------------------------------------------------------------
-- DETAIL_PEMINJAMAN  (localStorage: peminjaman[].detail[])
-- Memecah relasi M:N peminjaman <-> barang.
-- ---------------------------------------------------------------------
CREATE TABLE detail_peminjaman (
  id_detail        INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id_peminjaman    VARCHAR(8)  NOT NULL
                   REFERENCES peminjaman (id_peminjaman)
                   ON UPDATE CASCADE ON DELETE CASCADE,
  kode_barang      VARCHAR(7)  NOT NULL
                   REFERENCES barang (kode_barang)
                   ON UPDATE CASCADE ON DELETE RESTRICT,   -- riwayat tidak boleh hilang
  jumlah           INTEGER     NOT NULL,
  kondisi_kembali  kondisi_barang,                          -- NULL sampai dikembalikan

  CONSTRAINT detail_jumlah_min  CHECK (jumlah >= 1),
  CONSTRAINT detail_barang_uniq UNIQUE (id_peminjaman, kode_barang)
);

CREATE INDEX detail_barang_idx ON detail_peminjaman (kode_barang);

COMMIT;
