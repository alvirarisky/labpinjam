-- =====================================================================
-- LabPinjam :: Data demo (setara seed() di LabPinjam_Final.html)
-- Hanya untuk pengembangan. Kata sandi demo di-hash bcrypt via pgcrypto.
-- Peminjaman dibuat lewat alur status yang sebenarnya, sehingga stok
-- akhir dihitung oleh trigger (bukan diketik manual).
-- =====================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

INSERT INTO pengguna (id_pengguna, username, password_hash, nama, nomor_induk, peran) VALUES
  ('U001', 'laboran', crypt('admin123', gen_salt('bf', 10)), 'Rina Pratiwi',   'NIP 19870412',   'admin'),
  ('U002', 'mhs01',   crypt('mhs123',   gen_salt('bf', 10)), 'Bima Saputra',   'NIM 1030623001', 'peminjam'),
  ('U003', 'mhs02',   crypt('mhs123',   gen_salt('bf', 10)), 'Salsa Nur Aini', 'NIM 1030623002', 'peminjam');

-- Stok awal = stok penuh; trigger akan mengurangi saat pinjaman disetujui
INSERT INTO barang (kode_barang, nama_barang, kategori, stok_total, stok_tersedia, lokasi) VALUES
  ('BRG-001', 'Proyektor Epson EB-X51',   'Presentasi',      4,  4, 'Lemari A1'),
  ('BRG-002', 'Arduino Uno R3 Kit',       'Mikrokontroler', 15, 12, 'Rak B2'),   -- 3 unit di luar sistem (sesuai prototipe)
  ('BRG-003', 'Raspberry Pi 4 (4GB)',     'Mikrokontroler',  8,  8, 'Rak B3'),
  ('BRG-004', 'Kabel HDMI 5 m',           'Kabel & Adaptor',10, 10, 'Laci C1'),
  ('BRG-005', 'Router TP-Link Archer C6', 'Jaringan',        5,  4, 'Rak D1'),   -- 1 unit di luar sistem
  ('BRG-006', 'Kamera Canon EOS M50',     'Multimedia',      2,  2, 'Lemari A2'),
  ('BRG-007', 'Crimping Tool RJ45',       'Jaringan',        6,  0, 'Laci C2');  -- simulasi dipakai praktikum

-- PJM-0001: sudah dikembalikan (dibuat dengan tanggal lampau)
INSERT INTO peminjaman (id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('U002', CURRENT_DATE - 12, CURRENT_DATE - 11, CURRENT_DATE - 4, 'Praktikum IoT modul 3');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0001', 'BRG-002', 2);
UPDATE peminjaman SET status = 'Disetujui', catatan_admin = 'Disetujui', diproses_oleh = 'U001'
 WHERE id_peminjaman = 'PJM-0001';
UPDATE detail_peminjaman SET kondisi_kembali = 'Baik' WHERE id_peminjaman = 'PJM-0001';
UPDATE peminjaman SET status = 'Dikembalikan', tgl_dikembalikan = CURRENT_DATE - 4
 WHERE id_peminjaman = 'PJM-0001';

-- PJM-0002: disetujui, lewat jatuh tempo (tampil "Terlambat")
INSERT INTO peminjaman (id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('U003', CURRENT_DATE - 6, CURRENT_DATE - 5, CURRENT_DATE - 1, 'Presentasi tugas besar RPL');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0002', 'BRG-001', 1);
UPDATE peminjaman SET status = 'Disetujui', catatan_admin = 'Ambil di meja laboran', diproses_oleh = 'U001'
 WHERE id_peminjaman = 'PJM-0002';

-- PJM-0003: disetujui, masih berjalan
INSERT INTO peminjaman (id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('U002', CURRENT_DATE - 2, CURRENT_DATE - 1, CURRENT_DATE + 5, 'Pengujian prototipe smart home');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0003', 'BRG-003', 2);
UPDATE peminjaman SET status = 'Disetujui', diproses_oleh = 'U001' WHERE id_peminjaman = 'PJM-0003';

-- PJM-0004, PJM-0005: menunggu
INSERT INTO peminjaman (id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('U003', CURRENT_DATE - 1, CURRENT_DATE + 1, CURRENT_DATE + 3, 'Konfigurasi jaringan praktikum Jarkom');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0004', 'BRG-005', 1);

INSERT INTO peminjaman (id_pengguna, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('U002', CURRENT_DATE + 2, CURRENT_DATE + 4, 'Dokumentasi seminar himpunan');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0005', 'BRG-006', 1);

INSERT INTO log_aktivitas (pesan) VALUES ('Data demo dimuat (data simulasi).');

COMMIT;
