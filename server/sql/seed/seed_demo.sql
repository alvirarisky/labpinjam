-- =====================================================================
-- LabPinjam :: Data demo (SQLite), setara seed() di LabPinjam_Final.html
-- Hanya untuk pengembangan. Hash bcrypt cost 10 (dibuat dengan bcryptjs):
--   laboran / admin123,  mhs01 / mhs123,  mhs02 / mhs123
-- Peminjaman dibuat lewat alur status sebenarnya, jadi stok akhir
-- dihitung oleh trigger (bukan diketik manual).
-- =====================================================================

INSERT INTO pengguna (id_pengguna, username, password_hash, nama, nomor_induk, peran) VALUES
  ('U001', 'laboran', '$2b$10$lliqU6c6Xnkj8D88m4uRvuKX.u2J85p7n9Pmi6/EUGilMyezkmlL.', 'Rina Pratiwi',   'NIP 19870412',   'admin'),
  ('U002', 'mhs01',   '$2b$10$khABnsI1tmeGCmkT1j0FwO/wBt2QEYGrZQwQzq7d7dUjF8zy2tIJ6', 'Bima Saputra',   'NIM 1030623001', 'peminjam'),
  ('U003', 'mhs02',   '$2b$10$Qb0y5CB61Af4PEI4ZdLPhemYdBIzM3TPNuBPFDj9ZuHyxgl7TlEPC', 'Salsa Nur Aini', 'NIM 1030623002', 'peminjam');

-- Stok awal; trigger mengurangi saat pinjaman disetujui
INSERT INTO barang (kode_barang, nama_barang, kategori, stok_total, stok_tersedia, lokasi) VALUES
  ('BRG-001', 'Proyektor Epson EB-X51',   'Presentasi',       4,  4, 'Lemari A1'),
  ('BRG-002', 'Arduino Uno R3 Kit',       'Mikrokontroler',  15, 12, 'Rak B2'),   -- 3 unit di luar sistem (sesuai prototipe)
  ('BRG-003', 'Raspberry Pi 4 (4GB)',     'Mikrokontroler',   8,  8, 'Rak B3'),
  ('BRG-004', 'Kabel HDMI 5 m',           'Kabel & Adaptor', 10, 10, 'Laci C1'),
  ('BRG-005', 'Router TP-Link Archer C6', 'Jaringan',         5,  4, 'Rak D1'),   -- 1 unit di luar sistem
  ('BRG-006', 'Kamera Canon EOS M50',     'Multimedia',       2,  2, 'Lemari A2'),
  ('BRG-007', 'Crimping Tool RJ45',       'Jaringan',         6,  0, 'Laci C2');  -- simulasi dipakai praktikum

-- PJM-0001: sudah dikembalikan
INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('PJM-0001', 'U002', date('now','localtime','-12 days'), date('now','localtime','-11 days'),
        date('now','localtime','-4 days'), 'Praktikum IoT modul 3');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0001', 'BRG-002', 2);
UPDATE peminjaman SET status = 'Disetujui', catatan_admin = 'Disetujui', diproses_oleh = 'U001'
 WHERE id_peminjaman = 'PJM-0001';
UPDATE detail_peminjaman SET kondisi_kembali = 'Baik' WHERE id_peminjaman = 'PJM-0001';
UPDATE peminjaman SET status = 'Dikembalikan', tgl_dikembalikan = date('now','localtime','-4 days')
 WHERE id_peminjaman = 'PJM-0001';

-- PJM-0002: disetujui, lewat jatuh tempo (tampil "Terlambat")
INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('PJM-0002', 'U003', date('now','localtime','-6 days'), date('now','localtime','-5 days'),
        date('now','localtime','-1 days'), 'Presentasi tugas besar RPL');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0002', 'BRG-001', 1);
UPDATE peminjaman SET status = 'Disetujui', catatan_admin = 'Ambil di meja laboran', diproses_oleh = 'U001'
 WHERE id_peminjaman = 'PJM-0002';

-- PJM-0003: disetujui, masih berjalan
INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('PJM-0003', 'U002', date('now','localtime','-2 days'), date('now','localtime','-1 days'),
        date('now','localtime','+5 days'), 'Pengujian prototipe smart home');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0003', 'BRG-003', 2);
UPDATE peminjaman SET status = 'Disetujui', diproses_oleh = 'U001' WHERE id_peminjaman = 'PJM-0003';

-- PJM-0004, PJM-0005: menunggu
INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pengajuan, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('PJM-0004', 'U003', date('now','localtime','-1 days'), date('now','localtime','+1 days'),
        date('now','localtime','+3 days'), 'Konfigurasi jaringan praktikum Jarkom');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0004', 'BRG-005', 1);

INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pinjam, tgl_kembali_rencana, keperluan)
VALUES ('PJM-0005', 'U002', date('now','localtime','+2 days'), date('now','localtime','+4 days'),
        'Dokumentasi seminar himpunan');
INSERT INTO detail_peminjaman (id_peminjaman, kode_barang, jumlah) VALUES ('PJM-0005', 'BRG-006', 1);

INSERT INTO log_aktivitas (pesan) VALUES ('Data demo dimuat (data simulasi).');
