// =====================================================================
// LabPinjam :: Uji constraint & trigger (SQLite, @libsql/client)
// Menjalankan migration + seed di database memori, lalu 53 kasus uji.
//   node database/sqlite/test/uji_constraint.js
// Keluar dengan kode 1 jika ada kasus yang gagal.
// =====================================================================
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

const ROOT = path.join(__dirname, '..');
const db = createClient({ url: ':memory:' });

const hasil = [];
const val = async sql => Object.values((await db.execute(sql)).rows[0])[0];

// executeMultiple tidak bisa jalan di dalam transaksi interaktif, jadi tiap
// statement dipisah manual dan dijalankan satu per satu lewat tx.execute().
function pisahStatement(sql) {
  return sql.split(';').map(s => s.trim()).filter(Boolean);
}

async function harusGagal(kasus, sql) {
  const tx = await db.transaction('write');
  try {
    for (const stmt of pisahStatement(sql)) await tx.execute(stmt);
    hasil.push({ kasus, lulus: false, info: 'tidak ada error' });
  } catch (e) {
    hasil.push({ kasus, lulus: true, info: e.message });
  } finally {
    await tx.rollback();
  }
}

async function harusOk(kasus, sql, cek) {
  const tx = await db.transaction('write');
  try {
    if (sql) for (const stmt of pisahStatement(sql)) await tx.execute(stmt);
    const ok = Object.values((await tx.execute(`SELECT (${cek})`)).rows[0])[0] === 1;
    hasil.push({ kasus, lulus: ok, info: ok ? '' : 'cek bernilai salah: ' + cek });
    await tx.commit();
  } catch (e) {
    hasil.push({ kasus, lulus: false, info: e.message });
    await tx.rollback();
  }
}

const HASH = "'$2b$10$khABnsI1tmeGCmkT1j0FwO/wBt2QEYGrZQwQzq7d7dUjF8zy2tIJ6'";
const HARI = n => `date('now','localtime','${n >= 0 ? '+' : ''}${n} days')`;
const BRG = (kode, nama = 'X', total = 1, tersedia = 1) =>
  `INSERT INTO barang (kode_barang,nama_barang,kategori,stok_total,stok_tersedia,lokasi) VALUES ('${kode}','${nama}','Y',${total},${tersedia},'Z')`;
const PJM = (id, user, tp, tk, kep) =>
  `INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('${id}','${user}',${HARI(tp)},${HARI(tk)},'${kep}')`;

async function main() {
  await db.execute('PRAGMA foreign_keys = ON');

  const migrasi = fs.readdirSync(path.join(ROOT, 'migrations')).filter(f => f.endsWith('.sql')).sort();
  for (const f of migrasi) await db.executeMultiple(fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8'));
  await db.executeMultiple(fs.readFileSync(path.join(ROOT, 'seed_demo.sql'), 'utf8'));

  // ---------- integritas dasar ----------
  await harusOk('Seed menghasilkan stok sama dengan prototipe', null,
    `(SELECT group_concat(stok_tersedia, ',') FROM (SELECT stok_tersedia FROM barang ORDER BY kode_barang)) = '3,12,6,10,4,2,0'`);
  await harusOk('PJM-0002 tampil Terlambat di v_peminjaman', null,
    `(SELECT status_efektif FROM v_peminjaman WHERE id_peminjaman='PJM-0002') = 'Terlambat'`);

  // ---------- PENGGUNA (FR-01) ----------
  await harusGagal('Username duplikat', `INSERT INTO pengguna VALUES ('U009','mhs01',${HASH},'A','NIM 1','peminjam',CURRENT_TIMESTAMP)`);
  await harusGagal('Password disimpan teks asli', `INSERT INTO pengguna (id_pengguna,username,password_hash,nama,nomor_induk) VALUES ('U009','mhs09','mhs123','A','NIM 9')`);
  await harusGagal('Peran di luar daftar', `INSERT INTO pengguna (id_pengguna,username,password_hash,nama,nomor_induk,peran) VALUES ('U009','mhs09',${HASH},'A','NIM 9','dosen')`);
  await harusGagal('Ganti peran pengguna yang sudah punya riwayat', `UPDATE pengguna SET peran='admin' WHERE id_pengguna='U002'`);

  // ---------- BARANG (FR-02, NFR-04) ----------
  await harusGagal('Format kode salah (BRG-8)', BRG('BRG-8'));
  await harusGagal('Kode duplikat', BRG('BRG-001'));
  await harusGagal('Stok negatif', BRG('BRG-099', 'X', -1, 0));
  await harusGagal('Stok tersedia > stok total', `UPDATE barang SET stok_tersedia=99 WHERE kode_barang='BRG-004'`);
  await harusGagal('Stok berupa teks (tabel STRICT)', BRG('BRG-099', 'X', "'lima'", 1));
  await harusGagal('Nama barang kosong', BRG('BRG-099', '  '));
  await harusGagal('Hapus barang yang sedang dipinjam', `DELETE FROM barang WHERE kode_barang='BRG-003'`);
  await harusGagal('Nonaktifkan barang yang sedang dipinjam', `UPDATE barang SET aktif=0 WHERE kode_barang='BRG-003'`);
  await harusGagal('Hapus fisik barang yang punya riwayat', `DELETE FROM barang WHERE kode_barang='BRG-002'`);
  await harusOk('Soft delete barang yang hanya punya riwayat selesai',
    `UPDATE barang SET aktif=0 WHERE kode_barang='BRG-002'`, `(SELECT aktif FROM barang WHERE kode_barang='BRG-002') = 0`);
  await harusOk('Hapus barang tanpa riwayat',
    `DELETE FROM barang WHERE kode_barang='BRG-004'`, `NOT EXISTS (SELECT 1 FROM barang WHERE kode_barang='BRG-004')`);

  // ---------- PEMINJAMAN (FR-04) ----------
  await harusGagal('Tanggal kembali sebelum tanggal pinjam', PJM('PJM-0200', 'U002', 3, 1, 'Keperluan yang cukup'));
  await harusGagal('Lama pinjam 15 hari', PJM('PJM-0200', 'U002', 0, 15, 'Keperluan yang cukup'));
  await harusGagal('Tanggal pinjam sebelum tanggal pengajuan', PJM('PJM-0200', 'U002', -1, 1, 'Keperluan yang cukup'));
  await harusGagal('Tanggal tidak valid (2026-02-30)',
    `INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pengajuan,tgl_pinjam,tgl_kembali_rencana,keperluan) VALUES ('PJM-0200','U002','2026-02-28','2026-02-30','2026-03-02','Keperluan yang cukup')`);
  await harusGagal('Keperluan < 10 karakter', PJM('PJM-0200', 'U002', 0, 1, 'praktikum'));
  await harusGagal('Laboran mengajukan peminjaman', PJM('PJM-0200', 'U001', 0, 1, 'Keperluan yang cukup'));
  await harusGagal('Pengaju tidak terdaftar (FK)', PJM('PJM-0200', 'U999', 0, 1, 'Keperluan yang cukup'));
  await harusGagal('Format ID salah', PJM('PJM-1', 'U002', 0, 1, 'Keperluan yang cukup'));
  await harusGagal('Pengajuan baru langsung Disetujui',
    `INSERT INTO peminjaman (id_peminjaman,id_pengguna,tgl_pinjam,tgl_kembali_rencana,keperluan,status,diproses_oleh) VALUES ('PJM-0200','U002',${HARI(0)},${HARI(1)},'Keperluan yang cukup','Disetujui','U001')`);
  {
    // Pola ID otomatis yang dipakai backend (lihat README)
    const tp = await val(`SELECT ${HARI(0)}`);
    const tk = await val(`SELECT ${HARI(2)}`);
    const row = (await db.execute({
      sql: `INSERT INTO peminjaman (id_peminjaman, id_pengguna, tgl_pinjam, tgl_kembali_rencana, keperluan)
            VALUES ((SELECT 'PJM-' || printf('%04d', coalesce(max(CAST(substr(id_peminjaman, 5) AS INTEGER)), 0) + 1)
                       FROM peminjaman), ?, ?, ?, ?)
            RETURNING id_peminjaman`,
      args: ['U002', tp, tk, 'Praktikum mikrokontroler'],
    })).rows[0];
    const id = row.id_peminjaman;
    hasil.push({ kasus: 'ID otomatis MAX+1 -> PJM-0006', lulus: id === 'PJM-0006', info: id });
  }
  await harusOk('Pengajuan valid tepat 14 hari', PJM('PJM-0100', 'U003', 0, 14, 'Praktikum jaringan lanjut'),
    `EXISTS (SELECT 1 FROM peminjaman WHERE id_peminjaman='PJM-0100' AND status='Menunggu')`);

  // ---------- DETAIL ----------
  await harusGagal('Jumlah 0', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',0)`);
  await harusGagal('Barang tidak terdaftar (FK)', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-999',1)`);
  await harusGagal('Detail ditambah ke peminjaman yang sudah disetujui', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0003','BRG-005',1)`);
  await harusOk('Satu peminjaman memuat dua barang',
    `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',1),('PJM-0100','BRG-001',3)`,
    `(SELECT count(*) FROM detail_peminjaman WHERE id_peminjaman='PJM-0100') = 2`);
  await harusGagal('Barang sama dua kali di satu peminjaman', `INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0100','BRG-005',1)`);

  // ---------- PERSETUJUAN (FR-05) ----------
  await harusGagal('Tolak tanpa alasan', `UPDATE peminjaman SET status='Ditolak', diproses_oleh='U001' WHERE id_peminjaman='PJM-0004'`);
  await harusGagal('Disetujui tanpa diproses_oleh', `UPDATE peminjaman SET status='Disetujui' WHERE id_peminjaman='PJM-0004'`);
  await harusGagal('Disetujui oleh mahasiswa', `UPDATE peminjaman SET status='Disetujui', diproses_oleh='U003' WHERE id_peminjaman='PJM-0004'`);
  await harusGagal('Setujui saat stok salah satu barang tidak cukup',
    `UPDATE barang SET stok_tersedia=2 WHERE kode_barang='BRG-001';
     UPDATE peminjaman SET status='Disetujui', diproses_oleh='U001' WHERE id_peminjaman='PJM-0100'`);
  await harusOk('Stok tidak berubah setelah persetujuan gagal', null,
    `(SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-001') = 3 AND (SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-005') = 4`);
  await harusOk('Setujui mengurangi stok tersedia',
    `UPDATE peminjaman SET status='Disetujui', diproses_oleh='U001' WHERE id_peminjaman='PJM-0004'`,
    `(SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-005') = 3`);
  await harusOk('Tolak dengan alasan',
    `UPDATE peminjaman SET status='Ditolak', diproses_oleh='U001', catatan_admin='Kamera dipakai acara prodi' WHERE id_peminjaman='PJM-0005'`,
    `(SELECT status FROM peminjaman WHERE id_peminjaman='PJM-0005') = 'Ditolak' AND (SELECT stok_tersedia FROM barang WHERE kode_barang='BRG-006') = 2`);

  // ---------- STATE DIAGRAM (FR-07) ----------
  await harusGagal('Batalkan peminjaman yang sudah disetujui', `UPDATE peminjaman SET status='Dibatalkan', diproses_oleh=NULL WHERE id_peminjaman='PJM-0003'`);
  await harusGagal('Ditolak -> Disetujui', `UPDATE peminjaman SET status='Disetujui' WHERE id_peminjaman='PJM-0005'`);
  await harusGagal('Ubah keperluan setelah disetujui', `UPDATE peminjaman SET keperluan='Keperluan diganti belakangan' WHERE id_peminjaman='PJM-0003'`);
  await harusOk('Mahasiswa membatalkan pengajuan Menunggu',
    `UPDATE peminjaman SET status='Dibatalkan' WHERE id_peminjaman='PJM-0100'`,
    `(SELECT status FROM peminjaman WHERE id_peminjaman='PJM-0100') = 'Dibatalkan'`);

  // ---------- PENGEMBALIAN (FR-06) ----------
  await harusGagal('Kembalikan tanpa kondisi_kembali', `UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=${HARI(0)} WHERE id_peminjaman='PJM-0003'`);
  await harusGagal('Dikembalikan tanpa tgl_dikembalikan',
    `UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0003';
     UPDATE peminjaman SET status='Dikembalikan' WHERE id_peminjaman='PJM-0003'`);
  await harusGagal('Isi kondisi_kembali saat masih Menunggu',
    `${PJM('PJM-0101', 'U002', 0, 1, 'Keperluan yang cukup')};
     INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0101','BRG-005',1);
     UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0101'`);
  await harusOk('Kembali kondisi Baik -> stok tersedia bertambah',
    `UPDATE detail_peminjaman SET kondisi_kembali='Baik' WHERE id_peminjaman='PJM-0003';
     UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=${HARI(0)} WHERE id_peminjaman='PJM-0003'`,
    `(SELECT stok_total = 8 AND stok_tersedia = 8 FROM barang WHERE kode_barang='BRG-003')`);
  await harusOk('Kembali kondisi Hilang -> stok total berkurang',
    `UPDATE detail_peminjaman SET kondisi_kembali='Hilang' WHERE id_peminjaman='PJM-0002';
     UPDATE peminjaman SET status='Dikembalikan', tgl_dikembalikan=${HARI(0)} WHERE id_peminjaman='PJM-0002'`,
    `(SELECT stok_total = 3 AND stok_tersedia = 3 FROM barang WHERE kode_barang='BRG-001')`);
  await harusGagal('Dikembalikan -> Disetujui lagi', `UPDATE peminjaman SET status='Disetujui', tgl_dikembalikan=NULL WHERE id_peminjaman='PJM-0003'`);
  await harusOk('Hapus pengajuan Menunggu ikut menghapus detail (CASCADE)',
    `${PJM('PJM-0102', 'U002', 0, 1, 'Keperluan yang cukup')};
     INSERT INTO detail_peminjaman (id_peminjaman,kode_barang,jumlah) VALUES ('PJM-0102','BRG-005',1);
     DELETE FROM peminjaman WHERE id_peminjaman='PJM-0102'`,
    `NOT EXISTS (SELECT 1 FROM detail_peminjaman WHERE id_peminjaman='PJM-0102')`);

  // ---------- NFR-04 ----------
  await harusOk('0 <= stok_tersedia <= stok_total untuk semua barang', null,
    `NOT EXISTS (SELECT 1 FROM barang WHERE stok_tersedia < 0 OR stok_tersedia > stok_total)`);
  await harusOk('Tidak ada pelanggaran foreign key', null, `(SELECT count(*) FROM pragma_foreign_key_check) = 0`);

  hasil.forEach((h, i) =>
    console.log(`${String(i + 1).padStart(2)} ${h.lulus ? 'LULUS' : 'GAGAL'}  ${h.kasus}${h.info ? '  -- ' + h.info : ''}`));
  const lulus = hasil.filter(h => h.lulus).length;
  console.log(`\n${lulus} / ${hasil.length} lulus`);
  process.exit(lulus === hasil.length ? 0 : 1);
}

main();
