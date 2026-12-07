-- =====================================================================
-- LabPinjam :: Migration 002 (SQLite) - Aturan bisnis lintas tabel
--   * peran pengaju vs. laboran pemroses              (NFR-01)
--   * transisi status sesuai state diagram           (FR-05, FR-06, FR-07)
--   * mutasi stok saat disetujui / dikembalikan      (FR-05, FR-06, NFR-04)
--   * detail hanya bisa diubah saat Menunggu
--   * barang dengan pinjaman aktif tidak bisa dihapus (FR-02)
-- Backend TIDAK mengubah stok sendiri: cukup ubah status (dan isi
-- kondisi_kembali sebelum status Dikembalikan). Trigger yang bekerja.
-- Pesan RAISE di SQLite harus teks tetap, jadi tidak memuat ID.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Peran
-- ---------------------------------------------------------------------
CREATE TRIGGER peminjaman_cek_peran_ins
BEFORE INSERT ON peminjaman
BEGIN
  SELECT RAISE(ABORT, 'Pengaju harus berperan peminjam')
   WHERE (SELECT peran FROM pengguna WHERE id_pengguna = NEW.id_pengguna) <> 'peminjam';
  SELECT RAISE(ABORT, 'Pemroses harus berperan admin (laboran)')
   WHERE NEW.diproses_oleh IS NOT NULL
     AND (SELECT peran FROM pengguna WHERE id_pengguna = NEW.diproses_oleh) <> 'admin';
END;

CREATE TRIGGER peminjaman_cek_peran_upd
BEFORE UPDATE OF id_pengguna, diproses_oleh ON peminjaman
BEGIN
  SELECT RAISE(ABORT, 'Pengaju harus berperan peminjam')
   WHERE (SELECT peran FROM pengguna WHERE id_pengguna = NEW.id_pengguna) <> 'peminjam';
  SELECT RAISE(ABORT, 'Pemroses harus berperan admin (laboran)')
   WHERE NEW.diproses_oleh IS NOT NULL
     AND (SELECT peran FROM pengguna WHERE id_pengguna = NEW.diproses_oleh) <> 'admin';
END;

CREATE TRIGGER pengguna_cek_ganti_peran
BEFORE UPDATE OF peran ON pengguna
WHEN NEW.peran <> OLD.peran
BEGIN
  SELECT RAISE(ABORT, 'Peran tidak bisa diubah karena pengguna sudah punya riwayat peminjaman')
   WHERE EXISTS (SELECT 1 FROM peminjaman
                 WHERE id_pengguna = OLD.id_pengguna OR diproses_oleh = OLD.id_pengguna);
END;

-- ---------------------------------------------------------------------
-- 2. State diagram status peminjaman
--    (baru)    -> Menunggu
--    Menunggu  -> Disetujui | Ditolak | Dibatalkan
--    Disetujui -> Dikembalikan
--    Ditolak, Dibatalkan, Dikembalikan = final
-- ---------------------------------------------------------------------
CREATE TRIGGER peminjaman_status_awal
BEFORE INSERT ON peminjaman
WHEN NEW.status <> 'Menunggu'
BEGIN
  SELECT RAISE(ABORT, 'Peminjaman baru harus berstatus Menunggu');
END;

CREATE TRIGGER peminjaman_transisi
BEFORE UPDATE OF status ON peminjaman
WHEN NEW.status <> OLD.status AND NOT (
       (OLD.status = 'Menunggu'  AND NEW.status IN ('Disetujui', 'Ditolak', 'Dibatalkan'))
    OR (OLD.status = 'Disetujui' AND NEW.status = 'Dikembalikan'))
BEGIN
  SELECT RAISE(ABORT, 'Transisi status tidak diizinkan');
END;

CREATE TRIGGER peminjaman_kunci_data
BEFORE UPDATE OF id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan ON peminjaman
WHEN OLD.status <> 'Menunggu' AND (
       NEW.id_pengguna         IS NOT OLD.id_pengguna
    OR NEW.tgl_pengajuan       IS NOT OLD.tgl_pengajuan
    OR NEW.tgl_pinjam          IS NOT OLD.tgl_pinjam
    OR NEW.tgl_kembali_rencana IS NOT OLD.tgl_kembali_rencana
    OR NEW.keperluan           IS NOT OLD.keperluan)
BEGIN
  SELECT RAISE(ABORT, 'Peminjaman sudah diproses, data pengajuan tidak bisa diubah');
END;

-- ---------------------------------------------------------------------
-- 3. Mutasi stok otomatis
--    Menunggu  -> Disetujui    : stok_tersedia -= jumlah (gagal seluruhnya jika kurang)
--    Disetujui -> Dikembalikan : Baik / Rusak ringan  -> stok_tersedia += jumlah
--                                Rusak berat / Hilang -> stok_total   -= jumlah
-- ---------------------------------------------------------------------
CREATE TRIGGER peminjaman_setuju_cek
BEFORE UPDATE OF status ON peminjaman
WHEN OLD.status = 'Menunggu' AND NEW.status = 'Disetujui'
BEGIN
  SELECT RAISE(ABORT, 'Peminjaman tidak memiliki detail barang')
   WHERE NOT EXISTS (SELECT 1 FROM detail_peminjaman WHERE id_peminjaman = NEW.id_peminjaman);
  SELECT RAISE(ABORT, 'Stok tidak cukup atau barang tidak aktif')
   WHERE EXISTS (SELECT 1 FROM detail_peminjaman d
                 JOIN barang b ON b.kode_barang = d.kode_barang
                 WHERE d.id_peminjaman = NEW.id_peminjaman
                   AND (b.stok_tersedia < d.jumlah OR b.aktif = 0));
END;

CREATE TRIGGER peminjaman_setuju_stok
AFTER UPDATE OF status ON peminjaman
WHEN OLD.status = 'Menunggu' AND NEW.status = 'Disetujui'
BEGIN
  UPDATE barang
     SET stok_tersedia = stok_tersedia - (
           SELECT d.jumlah FROM detail_peminjaman d
            WHERE d.id_peminjaman = NEW.id_peminjaman AND d.kode_barang = barang.kode_barang)
   WHERE kode_barang IN (SELECT kode_barang FROM detail_peminjaman
                          WHERE id_peminjaman = NEW.id_peminjaman);
END;

CREATE TRIGGER peminjaman_kembali_cek
BEFORE UPDATE OF status ON peminjaman
WHEN OLD.status = 'Disetujui' AND NEW.status = 'Dikembalikan'
BEGIN
  SELECT RAISE(ABORT, 'Isi kondisi_kembali untuk semua barang sebelum mencatat pengembalian')
   WHERE EXISTS (SELECT 1 FROM detail_peminjaman
                 WHERE id_peminjaman = NEW.id_peminjaman AND kondisi_kembali IS NULL);
END;

CREATE TRIGGER peminjaman_kembali_stok
AFTER UPDATE OF status ON peminjaman
WHEN OLD.status = 'Disetujui' AND NEW.status = 'Dikembalikan'
BEGIN
  UPDATE barang
     SET stok_tersedia = stok_tersedia + (
           SELECT d.jumlah FROM detail_peminjaman d
            WHERE d.id_peminjaman = NEW.id_peminjaman AND d.kode_barang = barang.kode_barang)
   WHERE kode_barang IN (SELECT kode_barang FROM detail_peminjaman
                          WHERE id_peminjaman = NEW.id_peminjaman
                            AND kondisi_kembali IN ('Baik', 'Rusak ringan'));
  UPDATE barang
     SET stok_total = stok_total - (
           SELECT d.jumlah FROM detail_peminjaman d
            WHERE d.id_peminjaman = NEW.id_peminjaman AND d.kode_barang = barang.kode_barang)
   WHERE kode_barang IN (SELECT kode_barang FROM detail_peminjaman
                          WHERE id_peminjaman = NEW.id_peminjaman
                            AND kondisi_kembali IN ('Rusak berat', 'Hilang'));
END;

-- ---------------------------------------------------------------------
-- 4. Detail: barang & jumlah hanya bisa diubah saat Menunggu;
--    kondisi_kembali hanya boleh diisi saat Disetujui.
-- ---------------------------------------------------------------------
CREATE TRIGGER detail_cek_insert
BEFORE INSERT ON detail_peminjaman
BEGIN
  SELECT RAISE(ABORT, 'Detail hanya bisa ditambah saat status Menunggu')
   WHERE (SELECT status FROM peminjaman WHERE id_peminjaman = NEW.id_peminjaman) <> 'Menunggu';
  SELECT RAISE(ABORT, 'kondisi_kembali harus kosong saat pengajuan')
   WHERE NEW.kondisi_kembali IS NOT NULL;
END;

-- Induk yang sudah terhapus (ON DELETE CASCADE) menghasilkan NULL -> tidak diblok
CREATE TRIGGER detail_cek_delete
BEFORE DELETE ON detail_peminjaman
BEGIN
  SELECT RAISE(ABORT, 'Detail hanya bisa dihapus saat status Menunggu')
   WHERE (SELECT status FROM peminjaman WHERE id_peminjaman = OLD.id_peminjaman) <> 'Menunggu';
END;

CREATE TRIGGER detail_cek_ubah_barang
BEFORE UPDATE OF id_peminjaman, kode_barang, jumlah ON detail_peminjaman
WHEN (NEW.id_peminjaman IS NOT OLD.id_peminjaman
   OR NEW.kode_barang   IS NOT OLD.kode_barang
   OR NEW.jumlah        IS NOT OLD.jumlah)
BEGIN
  SELECT RAISE(ABORT, 'Barang/jumlah tidak bisa diubah setelah pengajuan diproses')
   WHERE (SELECT status FROM peminjaman WHERE id_peminjaman = OLD.id_peminjaman) <> 'Menunggu';
END;

CREATE TRIGGER detail_cek_kondisi
BEFORE UPDATE OF kondisi_kembali ON detail_peminjaman
WHEN NEW.kondisi_kembali IS NOT OLD.kondisi_kembali
BEGIN
  SELECT RAISE(ABORT, 'kondisi_kembali hanya bisa diisi saat status Disetujui')
   WHERE (SELECT status FROM peminjaman WHERE id_peminjaman = NEW.id_peminjaman) <> 'Disetujui';
END;

-- ---------------------------------------------------------------------
-- 5. Barang: tidak bisa dihapus/dinonaktifkan saat ada pinjaman aktif;
--    diubah_pada diperbarui otomatis.
-- ---------------------------------------------------------------------
CREATE TRIGGER barang_cek_hapus
BEFORE DELETE ON barang
BEGIN
  SELECT RAISE(ABORT, 'Barang tidak dapat dihapus karena masih ada pengajuan/peminjaman aktif')
   WHERE EXISTS (SELECT 1 FROM detail_peminjaman d
                 JOIN peminjaman p ON p.id_peminjaman = d.id_peminjaman
                 WHERE d.kode_barang = OLD.kode_barang
                   AND p.status IN ('Menunggu', 'Disetujui'));
END;

CREATE TRIGGER barang_cek_nonaktif
BEFORE UPDATE OF aktif ON barang
WHEN OLD.aktif = 1 AND NEW.aktif = 0
BEGIN
  SELECT RAISE(ABORT, 'Barang tidak dapat dihapus karena masih ada pengajuan/peminjaman aktif')
   WHERE EXISTS (SELECT 1 FROM detail_peminjaman d
                 JOIN peminjaman p ON p.id_peminjaman = d.id_peminjaman
                 WHERE d.kode_barang = OLD.kode_barang
                   AND p.status IN ('Menunggu', 'Disetujui'));
END;

CREATE TRIGGER barang_diubah_pada
AFTER UPDATE ON barang
WHEN NEW.diubah_pada IS OLD.diubah_pada
BEGIN
  UPDATE barang SET diubah_pada = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
   WHERE kode_barang = NEW.kode_barang;
END;
