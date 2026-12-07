-- =====================================================================
-- LabPinjam :: Migration 001 (SQLite) - Skema inti 4 entitas ERD
-- Target  : SQLite 3.37+ (tabel STRICT). better-sqlite3 sudah memenuhi.
-- WAJIB   : setiap koneksi menjalankan  PRAGMA foreign_keys = ON;
--           (SQLite mematikan FK secara default)
-- Konvensi: tanggal = TEXT 'YYYY-MM-DD' (waktu lokal), boolean = 0/1,
--           cap waktu = TEXT ISO-8601 UTC.
-- =====================================================================

-- ---------------------------------------------------------------------
-- PENGGUNA  (localStorage: db.pengguna[])
-- ---------------------------------------------------------------------
CREATE TABLE pengguna (
  id_pengguna    TEXT NOT NULL PRIMARY KEY,
  username       TEXT NOT NULL,
  password_hash  TEXT NOT NULL,                       -- bcrypt, bukan teks asli
  nama           TEXT NOT NULL,
  nomor_induk    TEXT NOT NULL,                       -- NIM / NIP
  peran          TEXT NOT NULL DEFAULT 'peminjam',
  dibuat_pada    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  CONSTRAINT pengguna_id_format CHECK (
    length(id_pengguna) BETWEEN 4 AND 10
    AND id_pengguna GLOB 'U[0-9][0-9][0-9]*'
    AND substr(id_pengguna, 2) NOT GLOB '*[^0-9]*'),
  CONSTRAINT pengguna_username_uniq  UNIQUE (username),
  CONSTRAINT pengguna_username_valid CHECK (
    length(username) BETWEEN 3 AND 30 AND username NOT GLOB '*[^a-z0-9_.]*'),
  CONSTRAINT pengguna_nomor_uniq     UNIQUE (nomor_induk),
  CONSTRAINT pengguna_nama_isi       CHECK (trim(nama) <> '' AND length(nama) <= 100),
  CONSTRAINT pengguna_peran          CHECK (peran IN ('admin', 'peminjam')),
  CONSTRAINT pengguna_hash_bcrypt    CHECK (
    length(password_hash) = 60 AND password_hash GLOB '$2[abxy]$[0-9][0-9]$*')
) STRICT;

-- ---------------------------------------------------------------------
-- BARANG  (localStorage: db.barang[])
-- ---------------------------------------------------------------------
CREATE TABLE barang (
  kode_barang    TEXT    NOT NULL PRIMARY KEY,
  nama_barang    TEXT    NOT NULL,
  kategori       TEXT    NOT NULL,
  lokasi         TEXT    NOT NULL,
  stok_total     INTEGER NOT NULL,
  stok_tersedia  INTEGER NOT NULL,
  kondisi        TEXT    NOT NULL DEFAULT 'Baik',      -- ada di prototipe
  aktif          INTEGER NOT NULL DEFAULT 1,           -- hapus = soft delete
  dibuat_pada    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  diubah_pada    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  CONSTRAINT barang_kode_format  CHECK (kode_barang GLOB 'BRG-[0-9][0-9][0-9]'),  -- FR-02
  CONSTRAINT barang_nama_isi     CHECK (trim(nama_barang) <> '' AND length(nama_barang) <= 100),
  CONSTRAINT barang_kategori_isi CHECK (trim(kategori) <> '' AND length(kategori) <= 50),
  CONSTRAINT barang_lokasi_isi   CHECK (trim(lokasi) <> '' AND length(lokasi) <= 50),
  CONSTRAINT barang_stok_total   CHECK (stok_total >= 0),                         -- FR-02
  CONSTRAINT barang_stok_valid   CHECK (stok_tersedia BETWEEN 0 AND stok_total),  -- NFR-04
  CONSTRAINT barang_kondisi      CHECK (kondisi IN ('Baik', 'Rusak ringan', 'Rusak berat', 'Hilang')),
  CONSTRAINT barang_aktif        CHECK (aktif IN (0, 1))
) STRICT;

CREATE INDEX barang_kategori_idx ON barang (kategori) WHERE aktif = 1;
CREATE INDEX barang_nama_idx     ON barang (nama_barang COLLATE NOCASE) WHERE aktif = 1;

-- ---------------------------------------------------------------------
-- PEMINJAMAN  (localStorage: db.peminjaman[])
-- ID PJM-xxxx dibuat saat INSERT, lihat README (SQLite tidak punya sequence).
-- "Terlambat" tidak disimpan; dihitung di v_peminjaman.
-- ---------------------------------------------------------------------
CREATE TABLE peminjaman (
  id_peminjaman        TEXT NOT NULL PRIMARY KEY,
  id_pengguna          TEXT NOT NULL
                       REFERENCES pengguna (id_pengguna)
                       ON UPDATE CASCADE ON DELETE RESTRICT,
  tgl_pengajuan        TEXT NOT NULL DEFAULT (date('now', 'localtime')),
  tgl_pinjam           TEXT NOT NULL,
  tgl_kembali_rencana  TEXT NOT NULL,
  tgl_dikembalikan     TEXT,
  keperluan            TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'Menunggu',
  catatan_admin        TEXT,
  diproses_oleh        TEXT
                       REFERENCES pengguna (id_pengguna)
                       ON UPDATE CASCADE ON DELETE RESTRICT,

  CONSTRAINT peminjaman_id_format CHECK (id_peminjaman GLOB 'PJM-[0-9][0-9][0-9][0-9]'),
  CONSTRAINT peminjaman_status    CHECK (status IN
    ('Menunggu', 'Disetujui', 'Ditolak', 'Dibatalkan', 'Dikembalikan')),
  -- Tanggal harus tanggal valid berformat YYYY-MM-DD
  CONSTRAINT peminjaman_tgl_format CHECK (
        date(tgl_pengajuan)       IS tgl_pengajuan
    AND date(tgl_pinjam)          IS tgl_pinjam
    AND date(tgl_kembali_rencana) IS tgl_kembali_rencana
    AND (tgl_dikembalikan IS NULL OR date(tgl_dikembalikan) IS tgl_dikembalikan)),
  -- FR-04: tanggal logis dan maksimal 14 hari
  CONSTRAINT peminjaman_tgl_urut  CHECK (tgl_kembali_rencana >= tgl_pinjam),
  CONSTRAINT peminjaman_maks_14   CHECK (julianday(tgl_kembali_rencana) - julianday(tgl_pinjam) <= 14),
  CONSTRAINT peminjaman_tgl_ajuan CHECK (tgl_pinjam >= tgl_pengajuan),
  -- FR-04: keperluan minimal 10 karakter
  CONSTRAINT peminjaman_keperluan CHECK (length(trim(keperluan)) >= 10),
  -- FR-05: penolakan wajib beralasan
  CONSTRAINT peminjaman_alasan_tolak CHECK (
    status <> 'Ditolak' OR length(trim(coalesce(catatan_admin, ''))) > 0),
  -- Yang sudah diproses laboran wajib punya diproses_oleh, yang belum harus NULL
  CONSTRAINT peminjaman_diproses CHECK (
    (status IN ('Disetujui', 'Ditolak', 'Dikembalikan')) = (diproses_oleh IS NOT NULL)),
  -- FR-06: tanggal dikembalikan terisi hanya saat status Dikembalikan
  CONSTRAINT peminjaman_tgl_kembali_isi CHECK (
    (status = 'Dikembalikan') = (tgl_dikembalikan IS NOT NULL)),
  CONSTRAINT peminjaman_tgl_kembali_valid CHECK (
    tgl_dikembalikan IS NULL OR tgl_dikembalikan >= tgl_pengajuan)
) STRICT;

CREATE INDEX peminjaman_pengguna_idx    ON peminjaman (id_pengguna, tgl_pengajuan DESC); -- FR-07
CREATE INDEX peminjaman_status_idx      ON peminjaman (status);                          -- FR-08
CREATE INDEX peminjaman_diproses_idx    ON peminjaman (diproses_oleh);
CREATE INDEX peminjaman_jatuh_tempo_idx ON peminjaman (tgl_kembali_rencana)
  WHERE status = 'Disetujui';                                                            -- FR-08

-- ---------------------------------------------------------------------
-- DETAIL_PEMINJAMAN  (localStorage: peminjaman[].detail[])
-- ---------------------------------------------------------------------
CREATE TABLE detail_peminjaman (
  id_detail        INTEGER PRIMARY KEY AUTOINCREMENT,
  id_peminjaman    TEXT    NOT NULL
                   REFERENCES peminjaman (id_peminjaman)
                   ON UPDATE CASCADE ON DELETE CASCADE,
  kode_barang      TEXT    NOT NULL
                   REFERENCES barang (kode_barang)
                   ON UPDATE CASCADE ON DELETE RESTRICT,   -- riwayat tidak boleh hilang
  jumlah           INTEGER NOT NULL,
  kondisi_kembali  TEXT,                                    -- NULL sampai dikembalikan

  CONSTRAINT detail_jumlah_min CHECK (jumlah >= 1),
  CONSTRAINT detail_kondisi    CHECK (kondisi_kembali IS NULL OR kondisi_kembali IN
    ('Baik', 'Rusak ringan', 'Rusak berat', 'Hilang')),
  CONSTRAINT detail_barang_uniq UNIQUE (id_peminjaman, kode_barang)
) STRICT;

CREATE INDEX detail_barang_idx ON detail_peminjaman (kode_barang);
