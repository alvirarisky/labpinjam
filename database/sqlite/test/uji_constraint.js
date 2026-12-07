// =====================================================================
// LabPinjam :: Uji constraint & trigger (SQLite, better-sqlite3)
// Menjalankan migration + seed di database memori, lalu 53 kasus uji.
//   npm i better-sqlite3
//   node database/sqlite/test/uji_constraint.js
// Keluar dengan kode 1 jika ada kasus yang gagal.
// =====================================================================
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const db = new Database(':memory:');
db.pragma('foreign_keys = ON');

const migrasi = fs.readdirSync(path.join(ROOT, 'migrations')).filter(f => f.endsWith('.sql')).sort();
db.transaction(() => {
  for (const f of migrasi) db.exec(fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8'));
  db.exec(fs.readFileSync(path.join(ROOT, 'seed_demo.sql'), 'utf8'));
})();

const hasil = [];
const val = sql => Object.values(db.prepare(sql).get())[0];

function harusGagal(kasus, sql) {
  db.exec('SAVEPOINT uji');
  try {
    db.exec(sql);
    hasil.push({ kasus, lulus: false, info: 'tidak ada error' });
  } catch (e) {
    hasil.push({ kasus, lulus: true, info: e.message });
  }
  db.exec('ROLLBACK TO uji; RELEASE uji');
}

function harusOk(kasus, sql, cek) {
  db.exec('SAVEPOINT uji');
  try {
    if (sql) db.exec(sql);
    const ok = val(`SELECT (${cek})`) === 1;
    hasil.push({ kasus, lulus: ok, info: ok ? '' : 'cek bernilai salah: ' + cek });
    db.exec('RELEASE uji');
  } catch (e) {
    hasil.push({ kasus, lulus: false, info: e.message });
    db.exec('ROLLBACK TO uji; RELEASE uji');
  }
}

const HASH = "'$2b$10$khABnsI1tmeGCmkT1j0FwO/wBt2QEYGrZQwQzq7d7dUjF8zy2tIJ6'";
const HARI = n => `date('now','localtime','${n >= 0 ? '+' : ''}${n} days')`;
const BRG = (kode, nama = 'X', total = 1, tersedia = 1) =>
  `INSERT INTO barang (kode_barang,nama_barang,kategori,stok_total,stok_tersedia,lokasi) VALUES ('${kode}','${nama}','Y',${total},${tersedia},'Z')`;
const PJM = (id, user, tp, tk, kep) =>
  `INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('${id}','${user}',${HARI(tp)},${HARI(tk)},'${kep}')`;

// ---------- integritas dasar ----------
harusOk('Seed menghasilkan stok sama dengan prototipe', null,
  `(SELECT group_concat(stok_tersedia, ',') FROM (SELECT stok_tersedia FROM barang ORDER BY kode_barang)) = '3,12,6,10,4,2,0'`);
harusOk('PJM-0002 tampil Terlambat di v_peminjaman', null,
  `(SELECT status_efektif FROM v_peminjaman WHERE id_peminjaman='PJM-0002') = 'Terlambat'`);

// ---------- PENGGUNA (FR-01) ----------
harusGagal('Username duplikat', `INSERT INTO pengguna VALUES ('U009','mhs01',${HASH},'A','NIM 1','peminjam',CURRENT_TIMESTAMP)`);
harusGagal('Password disimpan teks asli', `INSERT INTO pengguna (id_pengguna,username,password_hash,nama,nomor_induk) VALUES ('U009','mhs09','mhs123','A','NIM 9')`);
harusGagal('Peran di luar daftar', `INSERT INTO pengguna (id_pengguna,username,password_hash,nama,nomor_induk,peran) VALUES ('U009','mhs09',${HASH},'A','NIM 9','dosen')`);
harusGagal('Ganti peran pengguna yang sudah punya riwayat', `UPDATE pengguna SET peran='admin' WHERE id_pengguna='U002'`);

// ---------- BARANG (FR-02, NFR-04) ----------
harusGagal('Format kode salah (BRG-8)', BRG('BRG-8'));
harusGagal('Kode duplikat', BRG('BRG-001'));
harusGagal('Stok negatif', BRG('BRG-099', 'X', -1, 0));
harusGagal('Stok tersedia > stok total', `UPDATE barang SET stok_tersedia=99 WHERE kode_barang='BRG-004'`);
harusGagal('Stok berupa teks (tabel STRICT)', BRG('BRG-099', 'X', "'lima'", 1));
harusGagal('Nama barang kosong', BRG('BRG-099', '  '));
harusGagal('Hapus barang yang sedang dipinjam', `DELETE FROM barang WHERE kode_barang='BRG-003'`);
harusGagal('Nonaktifkan barang yang sedang dipinjam', `UPDATE barang SET aktif=0 WHERE kode_barang='BRG-003'`);
harusGagal('Hapus fisik barang yang punya riwayat', `DELETE FROM barang WHERE kode_barang='BRG-002'`);
harusOk('Soft delete barang yang hanya punya riwayat selesai',
  `UPDATE barang SET aktif=0 WHERE kode_barang='BRG-002'`, `(SELECT aktif FROM barang WHERE kode_barang='BRG-002') = 0`);
harusOk('Hapus barang tanpa riwayat',
  `DELETE FROM barang WHERE kode_barang='BRG-004'`, `NOT EXISTS (SELECT 1 FROM barang WHERE kode_barang='BRG-004')`);

// ---------- PEMINJAMAN (FR-04) ----------
harusGagal('Tanggal kembali sebelum tanggal pinjam', PJM('PJM-0200', 'U002', 3, 1, 'Keperluan yang cukup'));
harusGagal('Lama pinjam 15 hari', PJM('PJM-0200', 'U002', 0, 15, 'Keperluan yang cukup'));
harusGagal('Tanggal pinjam sebelum tanggal pengajuan', PJM('PJM-0200', 'U002', -1, 1, 'Keperluan yang cukup'));
harusGagal('Tanggal tidak valid (2026-02-30)',
  `INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pengajuan,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('PJM-0200','U002','2026-02-28','2026-02-30','2026-03-02','Keperluan yang cukup')`);
harusGagal('Keperluan < 10 karakter', PJM('PJM-0200', 'U002', 0, 1, 'praktikum'));
harusGagal('Laboran mengajukan peminjaman', PJM('PJM-0200', 'U001', 0, 1, 'Keperluan yang cukup'));
harusGagal('Pengaju tidak terdaftar (FK)', PJM('PJM-0200', 'U999', 0, 1, 'Keperluan yang cukup'));
harusGagal('Format ID salah', PJM('PJM-1', 'U002', 0, 1, 'Keperluan yang cukup'));
harusGagal('Pengajuan baru langsung Disetujui',
  `INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan,status,diproses_oleh) VALUES ('PJM-0200','U002',${HARI(0)},${HARI(1)},'Keperluan yang cukup','Disetujui','U001')`);
{
  // Pola ID otomatis yang dipakai backend (lihat README)
  const id = db.prepare(`
    INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pinjam, tgl_kembali_rencana, keperluan)
    VALUES ((SELECT 'PJM-' || printf('%04d', coalesce(max(CAST(substr(id_peminjaman, 5) AS INTEGER)), 0) + 1)
               FROM peminjaman), ?, ?, ?, ?)
    RETURNING id_peminjaman`).get('U002', val(`SELECT ${HARI(0)}`), val(`SELECT ${HARI(2)}`), 'Praktikum mikrokontroler').id_peminjaman;
  hasil.push({ kasus: 'ID otomatis MAX+1 -> PJM-0006', lulus: id === 'PJM-0006', info: id });
}
harusOk('Pengajuan valid tepat 14 hari', PJM('PJM-0100', 'U003', 0, 14, 'Praktikum jaringan lanjut'),
  `EXISTS (SELECT 1 FROM peminjaman WHERE id_peminjaman='PJM-0100' AND status='Menunggu')`);

// ---------- DETAIL ----------
harusGagal('Jumlah 0', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',0)`);
harusGagal('Barang tidak terdaftar (FK)', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-999',1)`);
harusGagal('Detail ditambah ke peminjaman yang sudah disetujui', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0003','BRG-005',1)`);
harusOk('Satu peminjaman memuat dua barang',
  `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',1),('PJM-0100','BRG-001',3)`,
  `(SELECT count(*) FROM detail_peminjaman WHERE id_peminjaman='PJM-0100') = 2`);
harusGagal('Barang sama dua kali di satu peminjaman', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',1)`);

// ---------- PERSETUJUAN (FR-05) ----------
harusGagal('Tolak tanpa alasan', `UPDATE peminjaman SET status='Ditolak', diproses_oleh='U001' WHERE id_peminjaman='PJM-0004'`);
harusGagal('Disetujui tanpa diproses_oleh', `UPDATE peminjaman SET status='Disetujui' WHERE id_peminjaman='PJM-0004'`);
harusGagal('Disetujui oleh mahasiswa', `UPDATE peminjaman SET status='Disetujui', diproses_oleh='U003' WHERE id_peminjaman='PJM-0004'`);
harusGagal('Setujui saat stok salah satu barang tidak cukup',
  `UPDATE barang SET stok_tersedia=2 WHERE kode_barang='BRG-001';
   UPDATE peminjaman SET status='Disetujui', diproses_oleh='U001' WHERE id_peminjaman='PJM-0100'`);
harusOk('Stok tidak berubah setelah persetujuan gagal', null,
  `(SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-001') = 3 AND (SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-005') = 4`);
harusOk('Setujui mengurangi stok tersedia',
  `UPDATE peminjaman SET status='Disetujui', diproses_oleh='U001' WHERE id_peminjaman='PJM-0004'`,
  `(SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-005') = 3`);
harusOk('Tolak dengan alasan',
  `UPDATE peminjaman SET status='Ditolak', diproses_oleh='U001', catatan_admin='Kamera dipakai acara prodi' WHERE id_peminjaman='PJM-0005'`,
  `(SELECT status FROM peminjaman WHERE id_peminjaman='PJM-0005') = 'Ditolak' AND (SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-006') = 2`);

// ---------- STATE DIAGRAM (FR-07) ----------
harusGagal('Batalkan peminjaman yang sudah disetujui', `UPDATE peminjaman SET status='Dibatalkan', diproses_oleh=NULL WHERE id_peminjaman='PJM-0003'`);
harusGagal('Ditolak -> Disetujui', `UPDATE peminjaman SET status='Disetujui' WHERE id_peminjaman='PJM-0005'`);
harusGagal('Ubah keperluan setelah disetujui', `UPDATE peminjaman SET keperluan='Keperluan diganti belakangan' WHERE id_peminjaman='PJM-0003'`);
harusOk('Mahasiswa membatalkan pengajuan Menunggu',
  `UPDATE peminjaman SET status='Dibatalkan' WHERE id_peminjaman='PJM-0100'`,
  `(SELECT status FROM peminjaman WHERE id_peminjaman='PJM-0100') = 'Dibatalkan'`);

// ---------- PENGEMBALIAN (FR-06) ----------
harusGagal('Kembalikan tanpa kondisi_kembali', `UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=${HARI(0)} WHERE id_peminjaman='PJM-0003'`);
harusGagal('Dikembalikan tanpa tgl_dikembalikan',
  `UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0003';
   UPDATE peminjaman SET status='Dikembalikan' WHERE id_peminjaman='PJM-0003'`);
harusGagal('Isi kondisi_kembali saat masih Menunggu',
  `${PJM('PJM-0101', 'U002', 0, 1, 'Keperluan yang cukup')};
   INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0101','BRG-005',1);
   UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0101'`);
harusOk('Kembali kondisi Baik -> stok tersedia bertambah',
  `UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0003';
   UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=${HARI(0)} WHERE id_peminjaman='PJM-0003'`,
  `(SELECT stok_total = 8 AND stok_tersedia = 8 FROM barang WHERE kode_barang='BRG-003')`);
harusOk('Kembali kondisi Hilang -> stok total berkurang',
  `UPDATE detail_peminjaman SET kondisi_kembali='Hilang' WHERE id_peminjaman='PJM-0002';
   UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=${HARI(0)} WHERE id_peminjaman='PJM-0002'`,
  `(SELECT stok_total = 3 AND stok_tersedia = 3 FROM barang WHERE kode_barang='BRG-001')`);
harusGagal('Dikembalikan -> Disetujui lagi', `UPDATE peminjaman SET status='Disetujui', tgl_dikembalikan=NULL WHERE id_peminjaman='PJM-0003'`);
harusOk('Hapus pengajuan Menunggu ikut menghapus detail (CASCADE)',
  `${PJM('PJM-0102', 'U002', 0, 1, 'Keperluan yang cukup')};
   INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0102','BRG-005',1);
   DELETE FROM peminjaman WHERE id_peminjaman='PJM-0102'`,
  `NOT EXISTS (SELECT 1 FROM detail_peminjaman WHERE id_peminjaman='PJM-0102')`);

// ---------- NFR-04 ----------
harusOk('0 <= stok_tersedia <= stok_total untuk semua barang', null,
  `NOT EXISTS (SELECT 1 FROM barang WHERE stok_tersedia < 0 OR stok_tersedia > stok_total)`);
harusOk('Tidak ada pelanggaran foreign key', null, `(SELECT count(*) FROM pragma_foreign_key_check) = 0`);

hasil.forEach((h, i) =>
  console.log(`${String(i + 1).padStart(2)} ${h.lulus ? 'LULUS' : 'GAGAL'}  ${h.kasus}${h.info ? '  -- ' + h.info : ''}`));
const lulus = hasil.filter(h => h.lulus).length;
console.log(`\n${lulus} / ${hasil.length} lulus`);
process.exit(lulus === hasil.length ? 0 : 1);
