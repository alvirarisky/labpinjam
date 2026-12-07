-- =====================================================================
-- LabPinjam :: Migration 002 - Aturan bisnis lintas tabel (trigger)
-- Hal-hal yang tidak bisa diungkapkan dengan CHECK satu baris:
--   * peran pengaju vs. laboran pemroses              (NFR-01)
--   * transisi status sesuai state diagram           (FR-05, FR-06, FR-07)
--   * mutasi stok saat disetujui / dikembalikan      (FR-05, FR-06, NFR-04)
--   * detail hanya bisa diubah saat Menunggu
--   * barang dengan pinjaman aktif tidak bisa dihapus (FR-02)
-- Catatan: backend TIDAK perlu (dan tidak boleh) mengubah stok sendiri
-- saat menyetujui/mengembalikan; cukup ubah status, trigger yang bekerja.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Peran: pengaju harus peminjam, pemroses harus admin
-- ---------------------------------------------------------------------
CREATE FUNCTION trg_peminjaman_cek_peran() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT peran FROM pengguna WHERE id_pengguna = NEW.id_pengguna) <> 'peminjam' THEN
    RAISE EXCEPTION 'Pengaju % bukan peminjam', NEW.id_pengguna
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.diproses_oleh IS NOT NULL AND
     (SELECT peran FROM pengguna WHERE id_pengguna = NEW.diproses_oleh) <> 'admin' THEN
    RAISE EXCEPTION 'Pemroses % bukan laboran (admin)', NEW.diproses_oleh
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER peminjaman_cek_peran
  BEFORE INSERT OR UPDATE OF id_pengguna, diproses_oleh ON peminjaman
  FOR EACH ROW EXECUTE FUNCTION trg_peminjaman_cek_peran();

-- Peran pengguna tidak boleh diganti jika sudah punya transaksi dengan peran lama
CREATE FUNCTION trg_pengguna_cek_ganti_peran() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.peran <> OLD.peran AND EXISTS (
       SELECT 1 FROM peminjaman
       WHERE id_pengguna = OLD.id_pengguna OR diproses_oleh = OLD.id_pengguna) THEN
    RAISE EXCEPTION 'Peran % tidak bisa diubah karena sudah punya riwayat peminjaman', OLD.id_pengguna
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER pengguna_cek_ganti_peran
  BEFORE UPDATE OF peran ON pengguna
  FOR EACH ROW EXECUTE FUNCTION trg_pengguna_cek_ganti_peran();

-- ---------------------------------------------------------------------
-- 2. State diagram status peminjaman
--    (baru)      -> Menunggu
--    Menunggu    -> Disetujui | Ditolak | Dibatalkan
--    Disetujui   -> Dikembalikan
--    Ditolak, Dibatalkan, Dikembalikan = final
-- ---------------------------------------------------------------------
CREATE FUNCTION trg_peminjaman_transisi() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'Menunggu' THEN
      RAISE EXCEPTION 'Peminjaman baru harus berstatus Menunggu, bukan %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = OLD.status THEN
    -- Data inti tidak boleh diubah setelah diproses
    IF OLD.status <> 'Menunggu' AND (
         NEW.tgl_pinjam, NEW.tgl_kembali_rencana, NEW.keperluan, NEW.id_pengguna)
         IS DISTINCT FROM
        (OLD.tgl_pinjam, OLD.tgl_kembali_rencana, OLD.keperluan, OLD.id_pengguna) THEN
      RAISE EXCEPTION 'Peminjaman % sudah diproses, data pengajuan tidak bisa diubah', OLD.id_peminjaman
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT (
       (OLD.status = 'Menunggu'  AND NEW.status IN ('Disetujui', 'Ditolak', 'Dibatalkan'))
    OR (OLD.status = 'Disetujui' AND NEW.status = 'Dikembalikan')
  ) THEN
    RAISE EXCEPTION 'Transisi status % -> % tidak diizinkan', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER peminjaman_transisi
  BEFORE INSERT OR UPDATE ON peminjaman
  FOR EACH ROW EXECUTE FUNCTION trg_peminjaman_transisi();

-- ---------------------------------------------------------------------
-- 3. Mutasi stok otomatis
--    Menunggu  -> Disetujui    : stok_tersedia -= jumlah (gagal jika kurang)
--    Disetujui -> Dikembalikan : Baik / Rusak ringan  -> stok_tersedia += jumlah
--                                Rusak berat / Hilang -> stok_total   -= jumlah
-- ---------------------------------------------------------------------
CREATE FUNCTION trg_peminjaman_mutasi_stok() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  d RECORD;
  sisa INTEGER;
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NULL;
  END IF;

  IF NEW.status = 'Disetujui' THEN
    IF NOT EXISTS (SELECT 1 FROM detail_peminjaman WHERE id_peminjaman = NEW.id_peminjaman) THEN
      RAISE EXCEPTION 'Peminjaman % tidak memiliki detail barang', NEW.id_peminjaman
        USING ERRCODE = 'check_violation';
    END IF;
    FOR d IN SELECT * FROM detail_peminjaman
             WHERE id_peminjaman = NEW.id_peminjaman ORDER BY kode_barang LOOP
      UPDATE barang SET stok_tersedia = stok_tersedia - d.jumlah, diubah_pada = now()
       WHERE kode_barang = d.kode_barang AND aktif AND stok_tersedia >= d.jumlah
       RETURNING stok_tersedia INTO sisa;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Stok % tidak cukup atau barang tidak aktif (diminta %)', d.kode_barang, d.jumlah
          USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;

  ELSIF NEW.status = 'Dikembalikan' THEN
    IF EXISTS (SELECT 1 FROM detail_peminjaman
               WHERE id_peminjaman = NEW.id_peminjaman AND kondisi_kembali IS NULL) THEN
      RAISE EXCEPTION 'Isi kondisi_kembali untuk semua barang % sebelum mencatat pengembalian', NEW.id_peminjaman
        USING ERRCODE = 'check_violation';
    END IF;
    FOR d IN SELECT * FROM detail_peminjaman
             WHERE id_peminjaman = NEW.id_peminjaman ORDER BY kode_barang LOOP
      IF d.kondisi_kembali IN ('Baik', 'Rusak ringan') THEN
        UPDATE barang SET stok_tersedia = stok_tersedia + d.jumlah, diubah_pada = now()
         WHERE kode_barang = d.kode_barang;
      ELSE
        UPDATE barang SET stok_total = stok_total - d.jumlah, diubah_pada = now()
         WHERE kode_barang = d.kode_barang;
      END IF;
    END LOOP;
  END IF;

  RETURN NULL;
END $$;

CREATE TRIGGER peminjaman_mutasi_stok
  AFTER UPDATE OF status ON peminjaman
  FOR EACH ROW EXECUTE FUNCTION trg_peminjaman_mutasi_stok();

-- ---------------------------------------------------------------------
-- 4. Detail: tambah/hapus/ubah barang & jumlah hanya saat Menunggu;
--    kondisi_kembali hanya boleh diisi saat Disetujui.
-- ---------------------------------------------------------------------
CREATE FUNCTION trg_detail_cek_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st status_peminjaman;
BEGIN
  SELECT status INTO st FROM peminjaman
   WHERE id_peminjaman = COALESCE(NEW.id_peminjaman, OLD.id_peminjaman);

  -- Penghapusan berantai dari peminjaman (ON DELETE CASCADE): induk sudah hilang
  IF NOT FOUND THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP IN ('INSERT', 'DELETE') THEN
    IF st <> 'Menunggu' THEN
      RAISE EXCEPTION 'Detail hanya bisa ditambah/dihapus saat status Menunggu (sekarang %)', st
        USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.kondisi_kembali IS NOT NULL THEN
      RAISE EXCEPTION 'kondisi_kembali harus kosong saat pengajuan'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- UPDATE
  IF (NEW.id_peminjaman, NEW.kode_barang, NEW.jumlah)
     IS DISTINCT FROM (OLD.id_peminjaman, OLD.kode_barang, OLD.jumlah)
     AND st <> 'Menunggu' THEN
    RAISE EXCEPTION 'Barang/jumlah tidak bisa diubah setelah pengajuan diproses'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.kondisi_kembali IS DISTINCT FROM OLD.kondisi_kembali AND st <> 'Disetujui' THEN
    RAISE EXCEPTION 'kondisi_kembali hanya bisa diisi saat status Disetujui (sekarang %)', st
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER detail_cek_status
  BEFORE INSERT OR UPDATE OR DELETE ON detail_peminjaman
  FOR EACH ROW EXECUTE FUNCTION trg_detail_cek_status();

-- ---------------------------------------------------------------------
-- 5. Barang: tidak bisa dinonaktifkan/dihapus saat ada pinjaman aktif,
--    dan stok_total tidak boleh di bawah jumlah yang sedang dipinjam.
-- ---------------------------------------------------------------------
CREATE FUNCTION trg_barang_cek_aktif() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  k VARCHAR(7) := COALESCE(OLD.kode_barang, NEW.kode_barang);
BEGIN
  IF (TG_OP = 'DELETE' OR (OLD.aktif AND NOT NEW.aktif)) AND EXISTS (
       SELECT 1 FROM detail_peminjaman dp
       JOIN peminjaman p USING (id_peminjaman)
       WHERE dp.kode_barang = k AND p.status IN ('Menunggu', 'Disetujui')) THEN
    RAISE EXCEPTION '% tidak dapat dihapus karena masih ada pengajuan/peminjaman aktif', k
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.diubah_pada := now();
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER barang_cek_aktif
  BEFORE UPDATE OR DELETE ON barang
  FOR EACH ROW EXECUTE FUNCTION trg_barang_cek_aktif();

COMMIT;
