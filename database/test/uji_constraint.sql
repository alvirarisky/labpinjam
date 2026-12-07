-- =====================================================================
-- LabPinjam :: Uji constraint & trigger
-- Jalankan setelah migration + seed_demo.sql. Semua perubahan di-ROLLBACK.
--   psql -d labpinjam -f test/uji_constraint.sql
-- =====================================================================
\set ON_ERROR_STOP 1
BEGIN;

CREATE TEMP TABLE hasil (no SERIAL, kasus TEXT, lulus BOOLEAN, info TEXT);

-- Harus GAGAL: menjalankan sql harus memunculkan error
CREATE FUNCTION pg_temp.harus_gagal(kasus TEXT, q TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE q;
    INSERT INTO hasil (kasus, lulus, info) VALUES (kasus, FALSE, 'tidak ada error');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO hasil (kasus, lulus, info) VALUES (kasus, TRUE, SQLERRM);
  END;
END $$;

-- Harus BERHASIL lalu kondisi cek bernilai TRUE
CREATE FUNCTION pg_temp.harus_ok(kasus TEXT, q TEXT, cek TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ok BOOLEAN;
BEGIN
  BEGIN
    IF q IS NOT NULL THEN EXECUTE q; END IF;
    EXECUTE 'SELECT (' || cek || ')' INTO ok;
    INSERT INTO hasil (kasus, lulus, info) VALUES (kasus, coalesce(ok, FALSE), cek);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO hasil (kasus, lulus, info) VALUES (kasus, FALSE, SQLERRM);
  END;
END $$;

\o /dev/null
-- ---------- PENGGUNA (FR-01) ----------
SELECT pg_temp.harus_gagal('Username duplikat',
  $q$INSERT INTO pengguna VALUES ('U009','mhs01',crypt('x',gen_salt('bf')),'A','NIM 1','peminjam')$q$);
SELECT pg_temp.harus_gagal('Password disimpan teks asli',
  $q$INSERT INTO pengguna VALUES ('U009','mhs09','mhs123','A','NIM 9','peminjam')$q$);
SELECT pg_temp.harus_gagal('Peran di luar enum',
  $q$INSERT INTO pengguna VALUES ('U009','mhs09',crypt('x',gen_salt('bf')),'A','NIM 9','dosen')$q$);
SELECT pg_temp.harus_gagal('Ganti peran pengguna yang sudah punya riwayat',
  $q$UPDATE pengguna SET peran='admin' WHERE id_pengguna='U002'$q$);

-- ---------- BARANG (FR-02, NFR-04) ----------
SELECT pg_temp.harus_gagal('Format kode salah (BRG-8)',
  $q$INSERT INTO barang (kode_barang,nama_barang,kategori,stok_total,stok_tersedia,lokasi) VALUES ('BRG-8','X','Y',1,1,'Z')$q$);
SELECT pg_temp.harus_gagal('Kode duplikat',
  $q$INSERT INTO barang (kode_barang,nama_barang,kategori,stok_total,stok_tersedia,lokasi) VALUES ('BRG-001','X','Y',1,1,'Z')$q$);
SELECT pg_temp.harus_gagal('Stok negatif',
  $q$INSERT INTO barang (kode_barang,nama_barang,kategori,stok_total,stok_tersedia,lokasi) VALUES ('BRG-099','X','Y',-1,0,'Z')$q$);
SELECT pg_temp.harus_gagal('Stok tersedia > stok total',
  $q$UPDATE barang SET stok_tersedia=99 WHERE kode_barang='BRG-004'$q$);
SELECT pg_temp.harus_gagal('Nama barang kosong',
  $q$INSERT INTO barang (kode_barang,nama_barang,kategori,stok_total,stok_tersedia,lokasi) VALUES ('BRG-099','  ','Y',1,1,'Z')$q$);
SELECT pg_temp.harus_gagal('Hapus barang yang sedang dipinjam',
  $q$DELETE FROM barang WHERE kode_barang='BRG-003'$q$);
SELECT pg_temp.harus_gagal('Nonaktifkan barang yang sedang dipinjam',
  $q$UPDATE barang SET aktif=FALSE WHERE kode_barang='BRG-003'$q$);
SELECT pg_temp.harus_gagal('Hapus fisik barang yang punya riwayat',
  $q$DELETE FROM barang WHERE kode_barang='BRG-002'$q$);
SELECT pg_temp.harus_ok('Soft delete barang yang hanya punya riwayat selesai',
  $q$UPDATE barang SET aktif=FALSE WHERE kode_barang='BRG-002'$q$,
  $c$NOT (SELECT aktif FROM barang WHERE kode_barang='BRG-002')$c$);
SELECT pg_temp.harus_ok('Hapus barang tanpa riwayat',
  $q$DELETE FROM barang WHERE kode_barang='BRG-004'$q$,
  $c$NOT EXISTS (SELECT 1 FROM barang WHERE kode_barang='BRG-004')$c$);

-- ---------- PEMINJAMAN (FR-04) ----------
SELECT pg_temp.harus_gagal('Tanggal kembali sebelum tanggal pinjam',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U002',CURRENT_DATE+3,CURRENT_DATE+1,'Keperluan yang cukup')$q$);
SELECT pg_temp.harus_gagal('Lama pinjam 15 hari',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U002',CURRENT_DATE,CURRENT_DATE+15,'Keperluan yang cukup')$q$);
SELECT pg_temp.harus_gagal('Tanggal pinjam sebelum tanggal pengajuan',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U002',CURRENT_DATE-1,CURRENT_DATE+1,'Keperluan yang cukup')$q$);
SELECT pg_temp.harus_gagal('Keperluan < 10 karakter',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U002',CURRENT_DATE,CURRENT_DATE+1,'praktikum')$q$);
SELECT pg_temp.harus_gagal('Laboran mengajukan peminjaman',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U001',CURRENT_DATE,CURRENT_DATE+1,'Keperluan yang cukup')$q$);
SELECT pg_temp.harus_gagal('Pengaju tidak terdaftar (FK)',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U999',CURRENT_DATE,CURRENT_DATE+1,'Keperluan yang cukup')$q$);
SELECT pg_temp.harus_gagal('Pengajuan baru langsung Disetujui',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan,status,diproses_oleh) VALUES ('U002',CURRENT_DATE,CURRENT_DATE+1,'Keperluan yang cukup','Disetujui','U001')$q$);
SELECT pg_temp.harus_ok('Pengajuan valid -> ID otomatis format PJM-xxxx, status Menunggu',
  $q$INSERT INTO peminjaman (id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('U002',CURRENT_DATE,CURRENT_DATE+2,'Praktikum mikrokontroler')$q$,
  $c$(SELECT id_peminjaman ~ '^PJM-[0-9]{4}$' AND status='Menunggu' FROM peminjaman WHERE keperluan='Praktikum mikrokontroler')$c$);
SELECT pg_temp.harus_ok('Pengajuan valid tepat 14 hari',
  $q$INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('PJM-0100','U003',CURRENT_DATE,CURRENT_DATE+14,'Praktikum jaringan lanjut')$q$,
  $c$EXISTS (SELECT 1 FROM peminjaman WHERE id_peminjaman='PJM-0100' AND status='Menunggu')$c$);

-- ---------- DETAIL ----------
SELECT pg_temp.harus_gagal('Jumlah 0',
  $q$INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',0)$q$);
SELECT pg_temp.harus_gagal('Barang tidak terdaftar (FK)',
  $q$INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-999',1)$q$);
SELECT pg_temp.harus_gagal('Detail ditambah ke peminjaman yang sudah disetujui',
  $q$INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0003','BRG-005',1)$q$);
SELECT pg_temp.harus_ok('Satu peminjaman memuat dua barang',
  $q$INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',1),('PJM-0100','BRG-001',3)$q$,
  $c$(SELECT count(*) FROM detail_peminjaman WHERE id_peminjaman='PJM-0100')=2$c$);
SELECT pg_temp.harus_gagal('Barang sama dua kali di satu peminjaman',
  $q$INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',1)$q$);

-- ---------- PERSETUJUAN (FR-05) ----------
SELECT pg_temp.harus_gagal('Tolak tanpa alasan',
  $q$UPDATE peminjaman SET status='Ditolak', diproses_oleh='U001' WHERE id_peminjaman='PJM-0004'$q$);
SELECT pg_temp.harus_gagal('Disetujui tanpa diproses_oleh',
  $q$UPDATE peminjaman SET status='Disetujui' WHERE id_peminjaman='PJM-0004'$q$);
SELECT pg_temp.harus_gagal('Disetujui oleh mahasiswa',
  $q$UPDATE peminjaman SET status='Disetujui', diproses_oleh='U003' WHERE id_peminjaman='PJM-0004'$q$);
SELECT pg_temp.harus_gagal('Setujui saat stok tidak cukup (semua barang dibatalkan jika satu kurang)',
  $q$UPDATE barang SET stok_tersedia=2 WHERE kode_barang='BRG-001';
     UPDATE peminjaman SET status='Disetujui', diproses_oleh='U001' WHERE id_peminjaman='PJM-0100'$q$);
SELECT pg_temp.harus_ok('Stok tidak berubah setelah persetujuan gagal',
  NULL, $c$(SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-001')=3
          AND (SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-005')=4$c$);
SELECT pg_temp.harus_ok('Setujui mengurangi stok tersedia',
  $q$UPDATE peminjaman SET status='Disetujui', diproses_oleh='U001' WHERE id_peminjaman='PJM-0004'$q$,
  $c$(SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-005')=3$c$);
SELECT pg_temp.harus_ok('Tolak dengan alasan',
  $q$UPDATE peminjaman SET status='Ditolak', diproses_oleh='U001', catatan_admin='Kamera dipakai acara prodi' WHERE id_peminjaman='PJM-0005'$q$,
  $c$(SELECT status FROM peminjaman WHERE id_peminjaman='PJM-0005')='Ditolak'
     AND (SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-006')=2$c$);

-- ---------- STATE DIAGRAM (FR-07) ----------
SELECT pg_temp.harus_gagal('Batalkan peminjaman yang sudah disetujui',
  $q$UPDATE peminjaman SET status='Dibatalkan', diproses_oleh=NULL WHERE id_peminjaman='PJM-0003'$q$);
SELECT pg_temp.harus_gagal('Ditolak -> Disetujui',
  $q$UPDATE peminjaman SET status='Disetujui' WHERE id_peminjaman='PJM-0005'$q$);
SELECT pg_temp.harus_gagal('Ubah keperluan setelah disetujui',
  $q$UPDATE peminjaman SET keperluan='Keperluan diganti belakangan' WHERE id_peminjaman='PJM-0003'$q$);
SELECT pg_temp.harus_ok('Mahasiswa membatalkan pengajuan Menunggu',
  $q$UPDATE peminjaman SET status='Dibatalkan' WHERE id_peminjaman='PJM-0100'$q$,
  $c$(SELECT status FROM peminjaman WHERE id_peminjaman='PJM-0100')='Dibatalkan'$c$);

-- ---------- PENGEMBALIAN (FR-06) ----------
SELECT pg_temp.harus_gagal('Kembalikan tanpa kondisi_kembali',
  $q$UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=CURRENT_DATE WHERE id_peminjaman='PJM-0003'$q$);
SELECT pg_temp.harus_gagal('Dikembalikan tanpa tgl_dikembalikan',
  $q$UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0003';
     UPDATE peminjaman SET status='Dikembalikan' WHERE id_peminjaman='PJM-0003'$q$);
SELECT pg_temp.harus_gagal('Isi kondisi_kembali saat masih Menunggu',
  $q$INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('PJM-0101','U002',CURRENT_DATE,CURRENT_DATE+1,'Keperluan yang cukup');
     INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0101','BRG-005',1);
     UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0101'$q$);
SELECT pg_temp.harus_ok('Kembali kondisi Baik -> stok tersedia bertambah',
  $q$UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0003';
     UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=CURRENT_DATE WHERE id_peminjaman='PJM-0003'$q$,
  $c$(SELECT (stok_total, stok_tersedia) = (8, 8) FROM barang WHERE kode_barang='BRG-003')$c$);
SELECT pg_temp.harus_ok('Kembali kondisi Hilang -> stok total berkurang',
  $q$UPDATE detail_peminjaman SET kondisi_kembali='Hilang' WHERE id_peminjaman='PJM-0002';
     UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=CURRENT_DATE WHERE id_peminjaman='PJM-0002'$q$,
  $c$(SELECT (stok_total, stok_tersedia) = (3, 3) FROM barang WHERE kode_barang='BRG-001')$c$);
SELECT pg_temp.harus_gagal('Dikembalikan -> Disetujui lagi',
  $q$UPDATE peminjaman SET status='Disetujui', tgl_dikembalikan=NULL WHERE id_peminjaman='PJM-0003'$q$);

-- ---------- NFR-04 ----------
SELECT pg_temp.harus_ok('0 <= stok_tersedia <= stok_total untuk semua barang', NULL,
  $c$NOT EXISTS (SELECT 1 FROM barang WHERE stok_tersedia < 0 OR stok_tersedia > stok_total)$c$);

\o
SELECT no, CASE WHEN lulus THEN 'LULUS' ELSE 'GAGAL' END AS hasil, kasus, info FROM hasil ORDER BY no;
SELECT count(*) FILTER (WHERE lulus) AS lulus, count(*) AS total FROM hasil;

ROLLBACK;
