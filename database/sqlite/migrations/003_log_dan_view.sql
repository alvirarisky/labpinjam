-- =====================================================================
-- LabPinjam :: Migration 003 (SQLite) - Log aktivitas & view (FR-08)
-- log_aktivitas = tabel PENDUKUNG di luar 4 entitas ERD (db.log[] di
-- prototipe). Hapus bagian log jika skema harus tepat 4 tabel.
-- "Hari ini" memakai waktu lokal server (date('now','localtime')).
-- =====================================================================

CREATE TABLE log_aktivitas (
  id_log       INTEGER PRIMARY KEY AUTOINCREMENT,
  waktu        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  id_pengguna  TEXT REFERENCES pengguna (id_pengguna)
               ON UPDATE CASCADE ON DELETE SET NULL,     -- NULL = sistem
  pesan        TEXT NOT NULL CHECK (trim(pesan) <> '')
) STRICT;

CREATE INDEX log_aktivitas_waktu_idx ON log_aktivitas (waktu DESC);

-- Status efektif: "Terlambat" dihitung, bukan disimpan
CREATE VIEW v_peminjaman AS
SELECT p.*,
       CASE WHEN p.status = 'Disetujui' AND p.tgl_kembali_rencana < date('now', 'localtime')
            THEN 'Terlambat' ELSE p.status END AS status_efektif,
       u.nama        AS nama_pengaju,
       u.nomor_induk AS nomor_induk_pengaju,
       a.nama        AS nama_pemroses
FROM peminjaman p
JOIN pengguna u ON u.id_pengguna = p.id_pengguna
LEFT JOIN pengguna a ON a.id_pengguna = p.diproses_oleh;

-- Ringkasan dashboard laboran
CREATE VIEW v_dashboard_ringkasan AS
SELECT
  (SELECT count(*) FROM peminjaman WHERE status = 'Menunggu')  AS menunggu,
  (SELECT count(*) FROM peminjaman WHERE status = 'Disetujui') AS dipinjam,
  (SELECT count(*) FROM peminjaman
    WHERE status = 'Disetujui' AND tgl_kembali_rencana < date('now', 'localtime')) AS terlambat,
  (SELECT count(*) FROM barang WHERE aktif = 1)                       AS jumlah_barang,
  (SELECT count(*) FROM barang WHERE aktif = 1 AND stok_tersedia = 0) AS stok_habis;
