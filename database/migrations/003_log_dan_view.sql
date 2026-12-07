-- =====================================================================
-- LabPinjam :: Migration 003 - Log aktivitas & view laporan (FR-08)
-- log_aktivitas adalah tabel PENDUKUNG di luar 4 entitas ERD; di
-- prototipe ia tersimpan sebagai db.log[] (dibatasi 40 entri).
-- Hapus bagian log jika ingin skema tepat 4 tabel.
-- =====================================================================

BEGIN;

CREATE TABLE log_aktivitas (
  id_log       BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  waktu        TIMESTAMPTZ NOT NULL DEFAULT now(),
  id_pengguna  VARCHAR(10) REFERENCES pengguna (id_pengguna)
               ON UPDATE CASCADE ON DELETE SET NULL,      -- NULL = sistem
  pesan        TEXT        NOT NULL CHECK (btrim(pesan) <> '')
);

CREATE INDEX log_aktivitas_waktu_idx ON log_aktivitas (waktu DESC);

-- Status efektif: "Terlambat" dihitung, bukan disimpan
CREATE VIEW v_peminjaman AS
SELECT p.*,
       CASE WHEN p.status = 'Disetujui' AND p.tgl_kembali_rencana < CURRENT_DATE
            THEN 'Terlambat' ELSE p.status::text END AS status_efektif,
       u.nama         AS nama_pengaju,
       u.nomor_induk  AS nomor_induk_pengaju,
       a.nama         AS nama_pemroses
FROM peminjaman p
JOIN pengguna u ON u.id_pengguna = p.id_pengguna
LEFT JOIN pengguna a ON a.id_pengguna = p.diproses_oleh;

-- Ringkasan dashboard laboran
CREATE VIEW v_dashboard_ringkasan AS
SELECT
  count(*) FILTER (WHERE status = 'Menunggu')                                          AS menunggu,
  count(*) FILTER (WHERE status = 'Disetujui')                                         AS dipinjam,
  count(*) FILTER (WHERE status = 'Disetujui' AND tgl_kembali_rencana < CURRENT_DATE)  AS terlambat,
  (SELECT count(*) FROM barang WHERE aktif)                                            AS jumlah_barang,
  (SELECT count(*) FROM barang WHERE aktif AND stok_tersedia = 0)                      AS stok_habis
FROM peminjaman;

COMMIT;
