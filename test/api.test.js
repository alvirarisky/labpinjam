'use strict';
// Uji API: node --test test/
process.env.TZ = 'Asia/Jakarta';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { open, addDays } = require('../server/db');
const { createApp } = require('../server/app');

let server, base, db;
before(async () => {
  db = await open(':memory:');
  server = createApp(db, { secret: 'uji' }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie, origin: base },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null), setCookie: sc };
  };
  return { get: u => call('GET', u), post: (u, b) => call('POST', u, b ?? {}), put: (u, b) => call('PUT', u, b), del: u => call('DELETE', u) };
}
const stok = async k => (await db.execute({ sql: 'SELECT stok_total t, stok_tersedia s FROM barang WHERE kode_barang=?', args: [k] })).rows[0];

let admin, mhs1, mhs2;

test('FR-01: login salah, kosong, dan benar', async () => {
  const c = client();
  let r = await c.post('/api/auth/login', { username: 'laboran', password: 'salah123' });
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'Nama pengguna atau kata sandi salah. Periksa kembali lalu coba lagi.');
  r = await c.post('/api/auth/login', {});
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.body.fields), ['username', 'password']);
  admin = client(); r = await admin.post('/api/auth/login', { username: 'laboran', password: 'admin123' });
  assert.equal(r.status, 200); assert.equal(r.body.user.peran, 'admin');
  assert.match(r.setCookie, /HttpOnly/i); assert.match(r.setCookie, /SameSite=Strict/i);
  assert.equal(r.body.user.password_hash, undefined);
  mhs1 = client(); await mhs1.post('/api/auth/login', { username: 'mhs01', password: 'mhs123' });
  mhs2 = client(); await mhs2.post('/api/auth/login', { username: 'mhs02', password: 'mhs123' });
  assert.equal((await mhs1.get('/api/auth/me')).body.user.nama, 'Bima Saputra');
});

test('FR-01: kata sandi tersimpan sebagai hash bcrypt', async () => {
  for (const u of (await db.execute('SELECT password_hash h FROM pengguna')).rows) assert.match(u.h, /^\$2[aby]\$10\$/);
});

test('FR-01: pembatasan percobaan login', async () => {
  const c = client();
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/auth/login', { username: 'mhs02', password: 'x' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { username: 'mhs02', password: 'mhs123' })).status, 429);
});

test('NFR-01: tanpa sesi, cookie palsu, dan peran salah ditolak', async () => {
  assert.equal((await client().get('/api/barang')).status, 401);
  const r = await fetch(base + '/api/barang', { headers: { cookie: 'sid=eyJpZCI6IlUwMDEiLCJleHAiOjk5OTk5OTk5OTk5OTl9.palsu' } });
  assert.equal(r.status, 401);
  assert.equal((await mhs1.get('/api/dashboard')).status, 403);
  assert.equal((await mhs1.post('/api/barang', { kode: 'BRG-099' })).status, 403);
  assert.equal((await mhs1.post('/api/peminjaman/PJM-0005/proses', { keputusan: 'setujui' })).status, 403);
  assert.equal((await admin.post('/api/peminjaman', {})).status, 403);
});

test('FR-02: tambah, validasi, ubah, hapus barang', async () => {
  let r = await admin.post('/api/barang', { kode: 'X1', nama: 'ab', kategori: '', stokTotal: -1, lokasi: '' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, { kode: 'Format kode: BRG-diikuti 3 angka, misal BRG-008.', nama: 'Nama barang minimal 3 karakter.',
    kategori: 'Pilih salah satu kategori.', stokTotal: 'Stok harus bilangan bulat 0 atau lebih.', lokasi: 'Lokasi simpan wajib diisi.' });
  r = await admin.post('/api/barang', { kode: 'BRG-001', nama: 'Duplikat', kategori: 'Lainnya', stokTotal: 1, lokasi: 'X' });
  assert.equal(r.body.fields.kode, 'Kode BRG-001 sudah dipakai.');
  r = await admin.post('/api/barang', { kode: 'brg-008', nama: 'Multimeter Digital DT830', kategori: 'Lainnya', stokTotal: 3, lokasi: 'Rak E1' });
  assert.equal(r.status, 201); assert.equal(r.body.barang.kode, 'BRG-008'); assert.equal(r.body.barang.stokTersedia, 3);
  // BRG-003: 2 unit sedang dipinjam
  r = await admin.put('/api/barang/BRG-003', { nama: 'Raspberry Pi 4 (4GB)', kategori: 'Mikrokontroler', stokTotal: 1, lokasi: 'Rak B3' });
  assert.equal(r.body.fields.stokTotal, 'Stok total tidak boleh kurang dari 2 unit yang sedang dipinjam.');
  r = await admin.put('/api/barang/BRG-003', { nama: 'Raspberry Pi 4 (4GB)', kategori: 'Mikrokontroler', stokTotal: 10, lokasi: 'Rak B3' });
  assert.deepEqual([r.body.barang.stokTotal, r.body.barang.stokTersedia], [10, 8]);
  r = await admin.del('/api/barang/BRG-001');
  assert.equal(r.status, 409); assert.match(r.body.error, /masih ada pengajuan\/peminjaman aktif/);
  r = await admin.del('/api/barang/BRG-008'); assert.equal(r.status, 200);
  assert.ok(!(await admin.get('/api/barang')).body.barang.some(b => b.kode === 'BRG-008'));
});

test('FR-03: katalog dengan pencarian dan filter kategori', async () => {
  let r = await mhs1.get('/api/barang?q=arduino');
  assert.deepEqual(r.body.barang.map(b => b.kode), ['BRG-002']);
  r = await mhs1.get('/api/barang?kategori=Jaringan');
  assert.deepEqual(r.body.barang.map(b => b.kode), ['BRG-005', 'BRG-007']);
});

test('FR-04: ajukan peminjaman dengan validasi', async () => {
  let r = await mhs1.post('/api/peminjaman', { kode: 'BRG-004', jumlah: 99, tglPinjam: addDays(-1), tglKembali: addDays(20), keperluan: 'pendek' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.fields, { jumlah: 'Jumlah melebihi stok tersedia (10 unit).', tglPinjam: 'Tanggal pinjam tidak boleh sebelum hari ini.',
    tglKembali: 'Lama peminjaman maksimal 14 hari.', keperluan: 'Keperluan wajib diisi minimal 10 karakter.' });
  r = await mhs1.post('/api/peminjaman', { kode: 'BRG-004', jumlah: 2, tglPinjam: addDays(1), tglKembali: addDays(3), keperluan: 'Praktikum Jaringan Komputer modul 4' });
  assert.equal(r.status, 201); assert.equal(r.body.peminjaman.id, 'PJM-0006'); assert.equal(r.body.peminjaman.status, 'Menunggu');
  assert.deepEqual(await stok('BRG-004'), { t: 10, s: 10 }, 'stok belum berubah saat Menunggu');
});

test('FR-05: tolak wajib alasan; setujui mengurangi stok', async () => {
  let r = await admin.post('/api/peminjaman/PJM-0006/proses', { keputusan: 'tolak', catatan: '' });
  assert.equal(r.status, 400); assert.equal(r.body.fields.catatan, 'Alasan penolakan wajib diisi.');
  r = await admin.post('/api/peminjaman/PJM-0006/proses', { keputusan: 'setujui', catatan: 'Ambil pukul 08.00' });
  assert.equal(r.status, 200); assert.equal(r.body.peminjaman.status, 'Disetujui'); assert.equal(r.body.peminjaman.diproses, 'U001');
  assert.deepEqual(await stok('BRG-004'), { t: 10, s: 8 });
  r = await admin.post('/api/peminjaman/PJM-0006/proses', { keputusan: 'tolak', catatan: 'x' });
  assert.equal(r.status, 409);
  r = await admin.post('/api/peminjaman/PJM-0004/proses', { keputusan: 'tolak', catatan: 'Router dipakai praktikum' });
  assert.equal(r.body.peminjaman.status, 'Ditolak');
});

test('FR-05: setujui gagal bila stok tidak cukup', async () => {
  const r1 = await mhs1.post('/api/peminjaman', { kode: 'BRG-006', jumlah: 2, tglPinjam: addDays(1), tglKembali: addDays(2), keperluan: 'Dokumentasi acara kampus' });
  await admin.post('/api/peminjaman/PJM-0005/proses', { keputusan: 'setujui' }); // BRG-006 tinggal 1
  const r = await admin.post(`/api/peminjaman/${r1.body.peminjaman.id}/proses`, { keputusan: 'setujui' });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'Stok tidak cukup: tersedia 1, diminta 2.');
  assert.deepEqual(await stok('BRG-006'), { t: 2, s: 1 });
});

test('FR-06: pengembalian baik menambah stok; hilang mengurangi stok total', async () => {
  let r = await admin.post('/api/peminjaman/PJM-0006/kembali', { kondisi: 'Baik' });
  assert.equal(r.body.peminjaman.status, 'Dikembalikan'); assert.deepEqual(await stok('BRG-004'), { t: 10, s: 10 });
  r = await admin.post('/api/peminjaman/PJM-0003/kembali', { kondisi: 'Hilang' });
  assert.equal(r.status, 200); assert.deepEqual(await stok('BRG-003'), { t: 8, s: 8 });
  r = await admin.post('/api/peminjaman/PJM-0003/kembali', { kondisi: 'Baik' });
  assert.equal(r.status, 409);
});

test('FR-07: status milik sendiri dan pembatalan', async () => {
  const id = (await mhs1.post('/api/peminjaman', { kode: 'BRG-002', jumlah: 1, tglPinjam: addDays(0), tglKembali: addDays(1), keperluan: 'Praktikum IoT modul 5' })).body.peminjaman.id;
  assert.ok((await mhs1.get('/api/peminjaman')).body.peminjaman.every(p => p.idPengguna === 'U002'));
  assert.equal((await mhs2.get(`/api/peminjaman/${id}`)).status, 404, 'tidak bisa melihat milik orang lain');
  assert.equal((await mhs2.post(`/api/peminjaman/${id}/batal`)).status, 404, 'tidak bisa membatalkan milik orang lain');
  let r = await mhs1.post(`/api/peminjaman/${id}/batal`);
  assert.equal(r.body.peminjaman.status, 'Dibatalkan');
  assert.equal((await mhs1.post(`/api/peminjaman/${id}/batal`)).status, 409);
  assert.equal((await mhs1.post('/api/peminjaman/PJM-0006/batal')).status, 409);
});

test('FR-08: dashboard ringkasan', async () => {
  const r = await admin.get('/api/dashboard');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.ringkasan, { menunggu: 1, dipinjam: 2, terlambat: 1, jenisBarang: 7 });
  assert.equal(r.body.perluTindakan[0].statusEfektif, 'Terlambat');
  assert.deepEqual(r.body.stokHabis.map(b => b.kode), ['BRG-007']);
  assert.ok(r.body.aktivitas.length > 0);
});

test('NFR-04: database menolak stok negatif atau melebihi total', async () => {
  await assert.rejects(() => db.execute("UPDATE barang SET stok_tersedia = -1 WHERE kode_barang='BRG-004'"), /CHECK/);
  await assert.rejects(() => db.execute("UPDATE barang SET stok_tersedia = 11 WHERE kode_barang='BRG-004'"), /CHECK/);
  await assert.rejects(() => db.execute("UPDATE peminjaman SET status='Menunggu' WHERE id_peminjaman='PJM-0001'"), /Transisi/);
});

test('logout menghapus sesi', async () => {
  const c = client(); await c.post('/api/auth/login', { username: 'mhs02', password: 'mhs123' }).catch(() => {});
  await mhs2.post('/api/auth/logout');
  assert.equal((await mhs2.get('/api/auth/me')).status, 401);
});
